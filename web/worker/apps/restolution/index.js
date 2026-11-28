// @ts-check
import { pairVoucherRows } from '../../lib/voucher-rows.js';
import { isoDate, num, renderApiFetchCard, retryAfterSeconds } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * One review voucher line. signedMinor is in øre (cents): positive debit, negative credit.
 * VAT lines carry the gross amount and a vat_inclusive ReAI output VAT code, so ReAI splits net and VAT.
 * @typedef {{ account: string, vatCode: string, vatRate: number, costCentre: string, description: string, signedMinor: number, sourceVatMinor: number }} RestoLine
 * @typedef {{ date: string, costCentres: string[], rows: number, reconciledOnly: boolean, lines: RestoLine[] }} RestoVoucher
 * @typedef {{ saleDate?: string, companyCode?: string, costCentreCode?: string, accountCode?: string, code?: string, amount?: unknown, netAmount?: unknown, vatAmount?: unknown, vatCode?: string }} RestoRow
 */

const BRAND = 'Restolution';
const SLUG = 'restolution';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Restolution Daily Sales Accounting';
const LEAD = 'Fetch one day’s bookkeeping rows from the Restolution JSON API and create one balanced review voucher in ReAI: payments and sales on the accounts set up in Restolution, with ReAI output VAT codes.';
const API_URL = 'https://jsonapi.restolution.fi/resto/api';
const SAMPLE_DATE = '2026-10-24';

/** Norwegian output VAT rates → gross (vat_inclusive) ReAI output VAT codes. 0 % sales use code 5 (zero-rated). */
const VAT_CODES = /** @type {Record<number, string>} */ ({ 25: '3', 15: '31', 12: '33', 0: '5' });

/** @param {string} isoDay @param {number} days */
function shiftDay(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Nearest Norwegian VAT rate for a row's net and VAT amounts (in cents).
 * @param {number} netMinor @param {number} vatMinor @param {RestoRow} row
 */
function vatRateOf(netMinor, vatMinor, row) {
  if (vatMinor === 0) return 0;
  if (netMinor === 0) throw new HttpError(400, `Restolution row ${row.accountCode}/${row.code} has VAT but no net amount.`);
  const pct = (vatMinor / netMinor) * 100;
  const rate = [25, 15, 12].find((r) => Math.abs(pct - r) <= 0.5);
  if (rate === undefined) throw new HttpError(400, `Restolution row ${row.accountCode}/${row.code} (VAT code ${row.vatCode ?? '?'}) has ${pct.toFixed(2)}% VAT. Only Norwegian rates 25, 15, 12 and 0% are supported.`);
  return rate;
}

/**
 * Builds one balanced review voucher from the bookkeeping rows of one sale date.
 * Documented signs: sales negative, payments positive, inpayments negative (all in cents, VAT included).
 * @param {RestoRow[]} rows
 * @param {string} date
 * @param {boolean} reconciledOnly
 * @returns {RestoVoucher}
 */
export function buildVoucher(rows, date, reconciledOnly) {
  /** @type {Map<string, RestoLine>} */
  const byKey = new Map();
  const centres = new Set();
  for (const r of rows) {
    const account = String(r.accountCode ?? '').trim();
    if (!/^[0-9]{4,6}$/.test(account)) throw new HttpError(400, `Restolution row ${r.code ?? ''} on ${date} has no valid bookkeeping account (${account || 'empty'}). Set the account in the Restolution bookkeeping settings.`);
    const amount = Math.round(num(r.amount));
    const net = Math.round(num(r.netAmount));
    const vat = Math.round(num(r.vatAmount));
    if (amount === 0) continue;
    const rate = vatRateOf(net, vat, r);
    const revenue = account.startsWith('3');
    const vatCode = rate > 0 || revenue ? /** @type {string} */ (VAT_CODES[rate]) : '0';
    const cc = String(r.costCentreCode ?? '').trim();
    if (cc) centres.add(cc);
    const kind = rate > 0 || revenue ? `sales ${rate}% VAT` : amount > 0 ? 'payments' : 'inpayments';
    const key = `${account}|${vatCode}|${cc}`;
    const line = byKey.get(key);
    if (line) {
      line.signedMinor += amount;
      line.sourceVatMinor += vat;
    } else {
      byKey.set(key, { account, vatCode, vatRate: rate, costCentre: cc, description: `${BRAND} ${kind}${cc ? ` cc ${cc}` : ''}`, signedMinor: amount, sourceVatMinor: vat });
    }
  }
  const lines = [...byKey.values()].filter((l) => l.signedMinor !== 0).sort((a, b) => b.signedMinor - a.signedMinor);
  return { date, costCentres: [...centres].sort(), rows: rows.length, reconciledOnly, lines };
}

/**
 * Calls one Restolution JSON API method with Basic access authentication.
 * Docs: https://web.restolution.fi/help/apidocs ("Basic access authentication": POST to
 * https://jsonapi.restolution.fi/resto/api, form parameter `request` with the plain JSON request, header
 * `Authorization: Basic base64(apiKey:secret)`; the apiKey field is then not required in the JSON).
 * @param {string} apiKey
 * @param {string} secret
 * @param {string} method
 * @param {Record<string, unknown>} params
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<any>}
 */
async function callApi(apiKey, secret, method, params, fetchImpl) {
  const request = JSON.stringify({ timestamp: new Date().toISOString(), requestID: `reai-${crypto.randomUUID()}`, method, params });
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { authorization: `Basic ${btoa(`${apiKey}:${secret}`)}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', accept: 'application/json' },
    body: new URLSearchParams({ request }).toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 429) {
    const wait = retryAfterSeconds(res);
    throw new HttpError(429, `${BRAND} API rate limit reached.${wait ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
  }
  /** @type {any} */
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, `${BRAND} rejected the API key and secret.`);
  if (!res.ok || !body || body.success !== true) {
    const message = typeof body?.message === 'string' ? body.message : `HTTP ${res.status}`;
    throw new HttpError(400, `${BRAND} API error: ${message}`.slice(0, 300));
  }
  return body.response ?? {};
}

/**
 * Fetches the bookkeeping rows for one sale date (getBookkeepingRows) and builds the review voucher.
 * The receipt window covers the date and the following night; rows are kept by `saleDate`.
 * @param {Record<string, string>} creds `apiKey`, `apiSecret`, `date`, optional `costCentres` (comma separated), `reconciledOnly` ('on')
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<RestoVoucher>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const apiKey = (creds.apiKey ?? '').trim();
  const secret = (creds.apiSecret ?? '').trim();
  if (!apiKey || !secret) throw new HttpError(400, 'Enter the Restolution JSON API key and secret.');
  const date = isoDate(creds.date);
  const reconciledOnly = creds.reconciledOnly === 'on';
  const costCentreCodes = (creds.costCentres ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  /** @type {Record<string, unknown>} */
  const params = {
    receiptTimeFromDate: `${date}T00:00:00`,
    receiptTimeUntilDate: `${shiftDay(date, 1)}T12:00:00`,
    reconciliatedDatesOnly: reconciledOnly,
    includeStorageData: false,
    excludeSalesData: false,
    ...(costCentreCodes.length > 0 ? { costCentreCodes } : {}),
  };
  const response = await callApi(apiKey, secret, 'getBookkeepingRows', params, fetchImpl);
  /** @type {RestoRow[]} */
  const all = Array.isArray(response?.bookkeepingRows) ? response.bookkeepingRows : [];
  const rows = all.filter((r) => String(r?.saleDate ?? '').slice(0, 10) === date);
  if (rows.length === 0) throw new HttpError(400, `${BRAND} returned no ${reconciledOnly ? 'reconciled ' : ''}bookkeeping rows for ${date}.${reconciledOnly ? ' Reconcile the day in Restolution first.' : ''}`);
  return buildVoucher(rows, date, reconciledOnly);
}

/** @returns {RestoVoucher} */
function sampleVoucher() {
  return buildVoucher(
    [
      { saleDate: SAMPLE_DATE, companyCode: '1', costCentreCode: '10', accountCode: '3000', code: '22', amount: -4812500, netAmount: 3850000, vatAmount: 962500, vatCode: '1' },
      { saleDate: SAMPLE_DATE, companyCode: '1', costCentreCode: '10', accountCode: '3010', code: '33', amount: -575000, netAmount: 500000, vatAmount: 75000, vatCode: '2' },
      { saleDate: SAMPLE_DATE, companyCode: '1', costCentreCode: '10', accountCode: '1920', code: '1', amount: 4630000, netAmount: 4630000, vatAmount: 0, vatCode: '0' },
      { saleDate: SAMPLE_DATE, companyCode: '1', costCentreCode: '10', accountCode: '1900', code: '2', amount: 557500, netAmount: 557500, vatAmount: 0, vatCode: '0' },
      { saleDate: SAMPLE_DATE, companyCode: '1', costCentreCode: '10', accountCode: '2900', code: '7', amount: 200000, netAmount: 200000, vatAmount: 0, vatCode: '0' },
    ],
    SAMPLE_DATE,
    true,
  );
}

/** @param {RestoLine} l */
function vatPartMinor(l) {
  if (l.vatRate <= 0) return 0;
  return l.signedMinor - Math.round((l.signedMinor * 100) / (100 + l.vatRate));
}

/** @param {RestoVoucher} v */
function marker(v) {
  return `${BRAND} ${v.date} [${v.costCentres.join(',') || 'all'}]`;
}

/** @param {RestoVoucher} v @param {string} currency @param {boolean} isSample */
function renderPreview(v, currency, isSample) {
  const debit = v.lines.filter((l) => l.signedMinor > 0).reduce((s, l) => s + l.signedMinor, 0);
  const credit = v.lines.filter((l) => l.signedMinor < 0).reduce((s, l) => s - l.signedMinor, 0);
  const diff = debit - credit;
  const balanced = diff === 0 && debit > 0;
  const outputVat = -v.lines.reduce((s, l) => s + vatPartMinor(l), 0);
  const sourceVat = v.lines.reduce((s, l) => s + l.sourceVatMinor, 0);
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} → REAI REVIEW VOUCHER`,
    title: `${v.date} · cost centres ${v.costCentres.join(', ') || 'all'}`,
    badge: balanced ? reaiBadge({ text: 'Balanced (0.00 diff)', tone: 'success' }) : reaiBadge({ text: `Diff ${formatMinor(Math.abs(diff))} ${currency}`, tone: 'danger' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Debit', value: `${formatMinor(debit)} ${currency}`, detail: 'Payments' })}
        ${reaiMetric({ label: 'Credit', value: `${formatMinor(credit)} ${currency}`, detail: 'Sales incl. VAT and inpayments' })}
        ${reaiMetric({ label: 'Output VAT', value: `${formatMinor(outputVat)} ${currency}`, detail: `Restolution: ${formatMinor(sourceVat)}; ReAI splits by VAT code` })}
      </div>
      <p class="muted-note">${v.reconciledOnly ? 'Reconciled days only.' : 'Includes days not yet reconciled in Restolution.'} Accounts come from the Restolution bookkeeping settings.</p>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Account</th><th>VAT code</th><th>Posting</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
        <tbody>${v.lines.map((l) => html`<tr><td class="mono">${l.account}</td><td class="mono">${l.vatCode}</td><td>${l.description}</td><td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td></tr>`)}</tbody>
      </table></div>
      ${balanced && !isSample
        ? html`<form class="stack-sm confirm-box" hx-post="${BASE_PATH}/book" hx-target="#${SLUG}-book" hx-swap="innerHTML">
            <input type="hidden" name="voucherJson" value="${JSON.stringify(v)}">
            <label class="check-row"><input type="checkbox" name="confirm" required> I checked these totals against the Restolution reports for the day.</label>
            <div><button type="submit" class="button primary">Create review voucher in ReAI</button></div>
          </form><div id="${SLUG}-book" class="stack-sm"></div>`
        : isSample
          ? reaiCallout({ tone: 'info', body: `Synthetic ${BRAND} bookkeeping rows loaded. Connect to ReAI and fetch a real day to book.` })
          : reaiCallout({ tone: 'warn', body: 'The rows do not balance (payments versus sales). Reconcile the day in Restolution before booking.' })}
    `,
  });
}

/**
 * Verifies that the VAT codes used exist in ReAI with the expected rate and gross (vat_inclusive) basis.
 * @param {import('../../lib/types.d.ts').Env} env @param {{ accessToken: string, tenantId: number }} session @param {RestoLine[]} lines
 */
async function assertVatCodes(env, session, lines) {
  const codes = /** @type {Array<{ code: string, rate: number, amountBasis: string, reverseCharge: boolean, vatType: string }>} */ (
    await reaiRequest(env, '/api/vat-codes', { token: session.accessToken, tenantId: session.tenantId })
  );
  for (const l of lines) {
    if (l.vatCode === '0') continue;
    const c = codes.find((x) => x.code === l.vatCode);
    if (!c || Math.round(c.rate) !== l.vatRate || c.reverseCharge || c.vatType === 'input_vat' || (l.vatRate > 0 && c.amountBasis !== 'vat_inclusive')) {
      throw new HttpError(400, `ReAI VAT code ${l.vatCode} (${l.vatRate}%) is not available as a gross output VAT code for this company.`);
    }
  }
}

/**
 * Handles /app/restolution/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE_PATH && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE_PATH}/`, request.url), 301);
  if (pathname === `${BASE_PATH}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const body = html`
      <section class="app-intro"><p class="eyebrow">RESTAURANT POS · NORDIC</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${renderApiFetchCard({
          basePath: BASE_PATH,
          targetId: `${SLUG}-output`,
          brand: BRAND,
          hint: 'Ask Restolution support (support@restolution.no) for a JSON API key and secret for your clients. Set the bookkeeping accounts in Restolution first; the voucher uses them.',
          fields: [
            { name: 'apiKey', label: 'JSON API key', placeholder: 'user_321681' },
            { name: 'apiSecret', label: 'Secret', type: 'password' },
            { name: 'date', label: 'Sale date', type: 'date', defaultValue: '$TODAY' },
            { name: 'costCentres', label: 'Cost centre codes (optional, comma separated)', required: false, placeholder: '10, 20' },
          ],
          extraFields: html`<label class="check-row"><input type="checkbox" name="reconciledOnly" checked> Only days reconciled in Restolution</label>`,
          sampleAction: true,
        })}
        <div id="${SLUG}-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${BASE_PATH}/`, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview(sampleVoucher(), 'NOK', true));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      const session = await readSession(env, request);
      const currency = session?.tenants.find((t) => t.id === session.tenantId)?.currencyCode ?? 'NOK';
      return htmlResponse(renderPreview(await fetchApi(creds), currency, false));
    }
    if (pathname === `${BASE_PATH}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
      if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm that you checked the totals first.');
      const v = /** @type {RestoVoucher} */ (JSON.parse(String(form.get('voucherJson') ?? '{}')));
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v.date ?? '') || !Array.isArray(v.lines) || v.lines.length === 0 || !Array.isArray(v.costCentres)) throw new HttpError(400, 'Invalid voucher.');
      if (!v.lines.every((l) => /^[0-9]{4,6}$/.test(l.account) && /^[0-9]{1,2}$/.test(l.vatCode) && Number.isInteger(l.signedMinor) && typeof l.description === 'string')) throw new HttpError(400, 'Invalid voucher line.');
      if (v.lines.reduce((s, l) => s + l.signedMinor, 0) !== 0) throw new HttpError(400, 'Voucher must balance to 0.00.');
      await assertVatCodes(env, session, v.lines);
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const existing = /** @type {Array<{ id: number, number: string, description?: string | null }>} */ (await reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: v.date, endDate: v.date, includeReversed: 'true' } }));
      const prefix = `${BRAND} ${v.date} [`;
      const mine = new Set(v.costCentres);
      const dup = existing.find((x) => {
        if (typeof x.description !== 'string' || !x.description.startsWith(prefix)) return false;
        const booked = x.description.slice(prefix.length).split(']')[0] ?? '';
        if (booked === 'all' || mine.size === 0) return true;
        return booked.split(',').some((cc) => mine.has(cc));
      });
      if (dup) return htmlResponse(reaiCallout({ tone: 'warn', title: `Already booked (${dup.number})`, body: html`Duplicate prevented: <a href="${reaiOrigin(env)}/voucher/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${dup.number} ↗</a>.` }));
      const created = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        ...auth,
        method: 'POST',
        body: {
          date: v.date,
          description: `${marker(v)} daily sales`.slice(0, 250),
          reviewReason: `${BRAND} bookkeeping rows imported via apps.reai.no${v.reconciledOnly ? '' : ' (day not necessarily reconciled)'}. Check against the Restolution day reports.`,
          postings: pairVoucherRows(v.lines.map((l) => ({ accountNumber: l.account, postingDate: v.date, currencyCode: company.currencyCode, amount: Number((l.signedMinor / 100).toFixed(2)), vatCode: l.vatCode, description: l.description }))),
        },
      }));
      const href = created.webUrl ?? `${reaiOrigin(env)}/voucher/${created.id}?tenantId=${session.tenantId}`;
      return htmlResponse(reaiCallout({ tone: 'success', title: `Created review voucher ${created.number}`, body: html`Open in ReAI: <a href="${href}" target="_blank" rel="noopener">Open voucher ${created.number} ↗</a>.` }));
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
