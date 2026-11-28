// @ts-check
import { assertPublicHttpsUrl, isoDate, num, retryAfterSeconds } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';
import { pairVoucherRows } from '../../lib/voucher-rows.js';

/**
 * One account of a Hii Retail General Ledger day. Amounts are øre in the store's currency, never negative.
 * glType is the generalLedgerType of the account's first posting (SALE, RETURN, TAX, TENDER, ...), '' if none found.
 * @typedef {{ accountId: string, debitMinor: number, creditMinor: number, glType: string, typeId: string }} HiiAccount
 * @typedef {{ tenantId: string, businessUnitId: string, date: string, accounts: HiiAccount[] }} HiiDay
 * Treatment per account: 'none' (VAT code 0), 'sales:<ReAI code>' or 'tax:<rate>'.
 * @typedef {{ reaiAccount: string, treatment: string }} AccountMapping
 * One voucher line. signedMinor: positive debit, negative credit. Sales lines are gross with a vat_inclusive output code.
 * @typedef {{ account: string, vatCode: string, vatRate: number, description: string, signedMinor: number }} HiiLine
 */

const SLUG = 'hiiretail';
const BRAND = 'Hii Retail';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Hii Retail General Ledger to ReAI';
const LEAD = 'Fetch the day’s General Ledger totals for one Hii Retail store and create one balanced review voucher in ReAI: tenders, sales by VAT rate with ReAI output VAT codes, rounding and gift cards.';
const TOKEN_URL = 'https://auth.retailsvc.com/oauth2/token';
const GL_API = 'https://general-ledger-api.retailsvc.com/api/v1';
const MAX_ACCOUNTS = 30;

/** ReAI output VAT codes for sales lines (NS 4102 defaults as in other POS apps). */
const SALES_CODES = /** @type {Record<string, { rate: number, label: string }>} */ ({
  3: { rate: 25, label: 'Sales 25% (code 3)' },
  31: { rate: 15, label: 'Sales 15% (code 31)' },
  33: { rate: 12, label: 'Sales 12% (code 33)' },
  5: { rate: 0, label: 'Sales 0%, zero rated (code 5)' },
  6: { rate: 0, label: 'Sales outside VAT (code 6)' },
});
const TAX_RATES = [25, 15, 12];
/** @type {Record<number, string>} */
const CODE_FOR_RATE = { 25: '3', 15: '31', 12: '33' };

/** @param {unknown} v */
const minor = (v) => Math.round(Math.abs(num(v)) * 100);

function osloToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * Reads the tenant id ("tid") from an OCMS client id, which is base64url encoded claims
 * (https://developer.hiiretail.com/docs/ocms/public/concepts/oauth2-authentication).
 * @param {string} clientId
 */
export function tenantFromClientId(clientId) {
  try {
    const text = atob(clientId.replace(/-/g, '+').replace(/_/g, '/'));
    return text.match(/^tid:\s*"?([A-Za-z0-9_-]+)"?\s*$/m)?.[1] ?? '';
  } catch {
    return '';
  }
}

/**
 * HTTPS JSON call that tolerates the documented empty 202/204 answers.
 * @param {string} url @param {RequestInit} init @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<any>}
 */
async function hiiJson(url, init, fetchImpl) {
  assertPublicHttpsUrl(url);
  const res = await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (res.status === 202 || res.status === 204) return null;
  if (res.status === 429) {
    const wait = retryAfterSeconds(res);
    throw new HttpError(429, `${BRAND} API rate limit reached.${wait ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, `${BRAND} rejected the client or it lacks the General Ledger permissions (HTTP ${res.status}). Check that the OCMS client is Authorized and its template grants gle.general-ledger.aggregations and gle.general-ledger.transactions.`);
  if (!res.ok) throw new HttpError(400, `${BRAND} API returned HTTP ${res.status}. Check the tenant ID, business unit ID and business date.`);
  return res.json();
}

/**
 * Fetches one store's General Ledger day from Hii Retail.
 * Docs:
 * - https://developer.hiiretail.com/docs/ocms/public/concepts/oauth2-authentication (POST https://auth.retailsvc.com/oauth2/token,
 *   Basic client_id:client_secret, grant_type=client_credentials, audience=https://hiiretail.com)
 * - https://developer.hiiretail.com/docs/general-ledger/concepts/api and https://general-ledger-api.retailsvc.com/schemas/v1/openapi.json
 *   (GET /tenants/{tenantId}/business-units/{businessUnitId}/general-ledgers:aggregations?businessDate= → aggregatedAmounts[]
 *   accountId, amountCredit, amountDebit; POST /tenants/{tenantId}/transactions:search?take&skip with businessDate,
 *   businessUnitIds, accountId → transactions[] generalLedgerType, typeId)
 * @param {Record<string, string>} creds `clientId`, `clientSecret`, `tenantId` (optional, read from the client id), `businessUnitId`, `date`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<HiiDay>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const clientId = (creds.clientId ?? '').trim();
  const clientSecret = (creds.clientSecret ?? '').trim();
  if (!clientId || !clientSecret) throw new HttpError(400, 'Enter the OCMS client ID and client secret.');
  const tenantId = (creds.tenantId ?? '').trim() || tenantFromClientId(clientId);
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(tenantId)) throw new HttpError(400, 'Enter your Hii Retail tenant ID.');
  const businessUnitId = (creds.businessUnitId ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(businessUnitId)) throw new HttpError(400, 'Enter the Hii Retail business unit (store) ID.');
  const date = isoDate(creds.date, '');
  if (!date) throw new HttpError(400, 'Choose a business date.');
  if (date >= osloToday()) throw new HttpError(400, 'Choose a business day that has ended. Today’s totals still change.');

  const tok = await hiiJson(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', audience: 'https://hiiretail.com' }).toString(),
    },
    fetchImpl,
  );
  const accessToken = typeof tok?.access_token === 'string' ? tok.access_token : '';
  if (!accessToken) throw new HttpError(400, `${BRAND} did not return an access token. The OCMS client must be Authorized.`);
  const headers = { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
  const t = encodeURIComponent(tenantId);

  const agg = await hiiJson(`${GL_API}/tenants/${t}/business-units/${encodeURIComponent(businessUnitId)}/general-ledgers:aggregations?businessDate=${date}`, { headers }, fetchImpl);
  if (agg === null) throw new HttpError(400, `${BRAND} is still preparing the totals for ${date}. Try again in a minute.`);
  /** @type {Map<string, HiiAccount>} */
  const byId = new Map();
  for (const a of /** @type {any[]} */ (Array.isArray(agg?.aggregatedAmounts) ? agg.aggregatedAmounts : [])) {
    const accountId = String(a?.accountId ?? '').trim();
    if (!accountId) continue;
    const row = byId.get(accountId) ?? { accountId, debitMinor: 0, creditMinor: 0, glType: '', typeId: '' };
    row.debitMinor += minor(a.amountDebit);
    row.creditMinor += minor(a.amountCredit);
    byId.set(accountId, row);
  }
  const accounts = [...byId.values()].filter((a) => a.debitMinor !== 0 || a.creditMinor !== 0);
  if (accounts.length === 0) throw new HttpError(400, `${BRAND} has no General Ledger postings for store ${businessUnitId} on ${date}.`);
  if (accounts.length > MAX_ACCOUNTS) throw new HttpError(400, `${BRAND} returned more than ${MAX_ACCOUNTS} accounts for one day. Book this day manually.`);
  const debit = accounts.reduce((s, a) => s + a.debitMinor, 0);
  const credit = accounts.reduce((s, a) => s + a.creditMinor, 0);
  if (debit !== credit) throw new HttpError(400, `The ${BRAND} totals for ${date} do not balance (debit ${formatMinor(debit)}, credit ${formatMinor(credit)}). The day may be blocked by a missing accounting rule.`);

  // One posting per account tells what kind of amount it holds (SALE, TAX, TENDER, ...) and its tax group.
  await Promise.all(accounts.map(async (a) => {
    const res = await hiiJson(
      `${GL_API}/tenants/${t}/transactions:search?take=1&skip=0`,
      { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ businessDate: date, businessUnitIds: [businessUnitId], accountId: a.accountId }) },
      fetchImpl,
    );
    const first = Array.isArray(res?.transactions) ? res.transactions[0] : undefined;
    a.glType = String(first?.generalLedgerType ?? '').toUpperCase();
    a.typeId = String(first?.typeId ?? '');
  }));
  accounts.sort((x, y) => x.accountId.localeCompare(y.accountId, 'en', { numeric: true }));
  return { tenantId, businessUnitId, date, accounts };
}

/**
 * Suggests a ReAI account and VAT treatment from the Hii Retail data.
 * @param {HiiAccount} a @param {HiiAccount[]} all
 * @returns {AccountMapping}
 */
export function suggestMapping(a, all) {
  const reaiAccount = /^[0-9]{4}$/.test(a.accountId) ? a.accountId : '';
  /** @param {string} s */
  const rateIn = (s) => TAX_RATES.find((r) => new RegExp(`(^|[^0-9])${r}([^0-9]|$)`).test(s));
  const taxes = all.filter((x) => x.glType === 'TAX');
  if (a.glType === 'TAX') {
    const r = rateIn(a.typeId) ?? rateIn(a.accountId);
    return { reaiAccount, treatment: r ? `tax:${r}` : '' };
  }
  if (a.glType === 'SALE' || a.glType === 'RETURN') {
    const sameGroup = taxes.find((x) => x.typeId && x.typeId === a.typeId);
    const r = (sameGroup ? rateIn(sameGroup.typeId) ?? rateIn(sameGroup.accountId) : undefined) ?? rateIn(a.typeId) ?? (taxes.length === 1 && taxes[0] ? rateIn(taxes[0].typeId) ?? rateIn(taxes[0].accountId) : undefined);
    return { reaiAccount, treatment: r ? `sales:${CODE_FOR_RATE[r]}` : taxes.length === 0 ? 'sales:5' : '' };
  }
  return { reaiAccount, treatment: a.glType ? 'none' : '' };
}

/**
 * Splits `total` over `weights` in proportion, largest remainder first, so the parts add up exactly.
 * @param {number} total @param {number[]} weights
 */
function apportion(total, weights) {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map((x) => Math.floor(x));
  let left = total - parts.reduce((s, p) => s + p, 0);
  const order = raw.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((p, q) => q.frac - p.frac);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    left -= 1;
  }
  return parts;
}

/**
 * Builds the balanced voucher lines. VAT accounts are folded into the gross sales of the same rate (split by sales
 * amount, separately for the credit and debit side), so ReAI books output VAT through real VAT codes.
 * @param {HiiDay} day @param {AccountMapping[]} mapping same order as day.accounts
 * @returns {HiiLine[]}
 */
export function buildVoucher(day, mapping) {
  if (mapping.length !== day.accounts.length) throw new HttpError(400, 'Map every Hii Retail account.');
  /** @type {HiiLine[]} */
  const lines = [];
  /** @type {Map<number, { sales: Array<{ a: HiiAccount, m: AccountMapping }>, taxDebit: number, taxCredit: number }>} */
  const groups = new Map(TAX_RATES.map((r) => [r, { sales: [], taxDebit: 0, taxCredit: 0 }]));
  day.accounts.forEach((a, i) => {
    const m = /** @type {AccountMapping} */ (mapping[i]);
    if (a.glType === 'TAX' && !m.treatment.startsWith('tax:')) throw new HttpError(400, `${BRAND} account ${a.accountId} holds VAT. Choose its VAT rate.`);
    const [kind, value] = m.treatment.split(':');
    if (kind !== 'tax' && !/^[0-9]{4}$/.test(m.reaiAccount)) throw new HttpError(400, `Enter a four digit ReAI account for ${BRAND} account ${a.accountId}.`);
    if (kind === 'tax') {
      const g = groups.get(Number(value));
      if (!g) throw new HttpError(400, `Choose a VAT rate for ${BRAND} account ${a.accountId}.`);
      g.taxDebit += a.debitMinor;
      g.taxCredit += a.creditMinor;
    } else if (kind === 'sales') {
      const code = SALES_CODES[String(value)];
      if (!code) throw new HttpError(400, `Choose a sales VAT code for ${BRAND} account ${a.accountId}.`);
      if (code.rate > 0) groups.get(code.rate)?.sales.push({ a, m });
      else {
        const desc = `${BRAND} ${a.accountId} ${code.label}`;
        if (a.creditMinor) lines.push({ account: m.reaiAccount, vatCode: String(value), vatRate: 0, description: desc, signedMinor: -a.creditMinor });
        if (a.debitMinor) lines.push({ account: m.reaiAccount, vatCode: String(value), vatRate: 0, description: `${desc} returns`, signedMinor: a.debitMinor });
      }
    } else if (kind === 'none') {
      const desc = `${BRAND} ${a.accountId}${a.glType ? ` ${a.glType.toLowerCase()}` : ''}`;
      if (a.debitMinor) lines.push({ account: m.reaiAccount, vatCode: '0', vatRate: 0, description: desc, signedMinor: a.debitMinor });
      if (a.creditMinor) lines.push({ account: m.reaiAccount, vatCode: '0', vatRate: 0, description: desc, signedMinor: -a.creditMinor });
    } else {
      throw new HttpError(400, `Choose how to book ${BRAND} account ${a.accountId}.`);
    }
  });
  for (const [rate, g] of groups) {
    const salesCredit = g.sales.reduce((s, x) => s + x.a.creditMinor, 0);
    const salesDebit = g.sales.reduce((s, x) => s + x.a.debitMinor, 0);
    const net = salesCredit - salesDebit;
    const tax = g.taxCredit - g.taxDebit;
    if (g.sales.length === 0 && g.taxCredit + g.taxDebit === 0) continue;
    if (g.sales.length === 0) throw new HttpError(400, `There is ${rate}% VAT but no sales account at ${rate}%. Check the VAT choices.`);
    const expected = Math.round((net * rate) / 100);
    if (Math.abs(tax - expected) > Math.max(100, Math.round(Math.abs(net) * 0.002))) {
      throw new HttpError(400, `The ${rate}% VAT (${formatMinor(tax)}) does not match ${rate}% of the sales mapped to it (${formatMinor(expected)}). Check the VAT choices.`);
    }
    if ((g.taxCredit > 0 && salesCredit === 0) || (g.taxDebit > 0 && salesDebit === 0)) throw new HttpError(400, `The ${rate}% VAT has no matching sales on the same side. Book this day manually.`);
    const creditShares = apportion(g.taxCredit, g.sales.map((x) => x.a.creditMinor));
    const debitShares = apportion(g.taxDebit, g.sales.map((x) => x.a.debitMinor));
    const code = CODE_FOR_RATE[rate] ?? '';
    g.sales.forEach((x, i) => {
      const desc = `${BRAND} ${x.a.accountId} sales ${rate}%`;
      const c = x.a.creditMinor + (creditShares[i] ?? 0);
      const d = x.a.debitMinor + (debitShares[i] ?? 0);
      if (c) lines.push({ account: x.m.reaiAccount, vatCode: code, vatRate: rate, description: desc, signedMinor: -c });
      if (d) lines.push({ account: x.m.reaiAccount, vatCode: code, vatRate: rate, description: `${desc} returns`, signedMinor: d });
    });
  }
  if (lines.reduce((s, l) => s + l.signedMinor, 0) !== 0) throw new HttpError(400, 'The voucher does not balance.');
  return lines;
}

/** @returns {HiiDay} */
function sampleDay() {
  return {
    tenantId: 'SAMPLE',
    businessUnitId: 'NO001',
    date: '2026-10-24',
    accounts: [
      { accountId: '1900', debitMinor: 100000, creditMinor: 0, glType: 'TENDER', typeId: 'cash' },
      { accountId: '1920', debitMinor: 1050000, creditMinor: 50000, glType: 'TENDER', typeId: 'DEFAULT' },
      { accountId: '2700', debitMinor: 10000, creditMinor: 200000, glType: 'TAX', typeId: 'Standard-25' },
      { accountId: '2701', debitMinor: 0, creditMinor: 19565, glType: 'TAX', typeId: 'Food-15' },
      { accountId: '3000', debitMinor: 40000, creditMinor: 800000, glType: 'SALE', typeId: 'Standard-25' },
      { accountId: '3030', debitMinor: 0, creditMinor: 130435, glType: 'SALE', typeId: 'Food-15' },
    ],
  };
}

/** @param {HiiLine[]} lines */
function renderLines(lines) {
  const debit = lines.filter((l) => l.signedMinor > 0).reduce((s, l) => s + l.signedMinor, 0);
  return html`<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Account</th><th>VAT code</th><th>Posting</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${lines.map((l) => html`<tr><td class="mono">${l.account}</td><td class="mono">${l.vatCode}</td><td>${l.description}</td><td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td></tr>`)}</tbody>
    </table></div>
    <p class="muted-note">Balanced: ${formatMinor(debit)} debit and credit. Sales lines include VAT; ReAI splits net and VAT from the VAT code.</p>`;
}

/** @param {string} treatment @param {string} glType */
function treatmentOptions(treatment, glType) {
  const opts = [
    ...(glType === 'TAX' ? [] : [['none', 'No VAT (code 0)']]),
    ...Object.entries(SALES_CODES).map(([code, c]) => [`sales:${code}`, c.label]),
    ...TAX_RATES.map((r) => [`tax:${r}`, `VAT account ${r}%`]),
  ];
  return html`<option value=""${treatment ? '' : html` selected`}>Choose…</option>${opts.map(([v, label]) => html`<option value="${v}"${v === treatment ? html` selected` : ''}>${label}</option>`)}`;
}

/** @param {HiiDay} day @param {boolean} isSample */
function renderPreview(day, isSample) {
  const mapping = day.accounts.map((a) => suggestMapping(a, day.accounts));
  const debit = day.accounts.reduce((s, a) => s + a.debitMinor, 0);
  /** @type {HiiLine[] | null} */
  let lines = null;
  try {
    lines = buildVoucher(day, mapping);
  } catch {
    lines = null;
  }
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} GENERAL LEDGER → REAI REVIEW VOUCHER`,
    title: `Store ${day.businessUnitId} · ${day.date}`,
    badge: isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: 'Balanced in Hii Retail', tone: 'success' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Debit = credit', value: formatMinor(debit), detail: 'Store currency' })}
        ${reaiMetric({ label: 'Accounts', value: String(day.accounts.length), detail: 'From the General Ledger' })}
      </div>
      <form class="stack-sm" hx-post="${BASE_PATH}/book" hx-target="#${SLUG}-book" hx-swap="innerHTML">
        <input type="hidden" name="dayJson" value="${JSON.stringify(day)}">
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>Hii Retail account</th><th>Kind</th><th class="num">Debit</th><th class="num">Credit</th><th>ReAI account</th><th>Booking</th></tr></thead>
          <tbody>${day.accounts.map((a, i) => html`<tr>
            <td class="mono">${a.accountId}</td><td>${a.glType || 'Unknown'}${a.typeId ? html`<div class="muted-note">${a.typeId}</div>` : ''}</td>
            <td class="num">${a.debitMinor ? formatMinor(a.debitMinor) : ''}</td><td class="num">${a.creditMinor ? formatMinor(a.creditMinor) : ''}</td>
            <td><input name="account_${i}" value="${mapping[i]?.reaiAccount ?? ''}" pattern="[0-9]{4}" inputmode="numeric" size="5" aria-label="ReAI account for ${a.accountId}"></td>
            <td><select name="treatment_${i}" required aria-label="Booking for ${a.accountId}">${treatmentOptions(mapping[i]?.treatment ?? '', a.glType)}</select></td>
          </tr>`)}</tbody>
        </table></div>
        <p class="muted-note">VAT accounts are added to the sales at the same rate, so ReAI books output VAT through its VAT codes and the ReAI account of a VAT row is not used. Check the suggested accounts and rates before booking.</p>
        ${isSample
          ? ''
          : html`<label class="check-row"><input type="checkbox" name="confirm"> I checked these totals in the Hii Retail General Ledger tool, and the store trades in the company currency.</label>
            <div class="inline-row">
              <button type="button" class="button secondary" hx-post="${BASE_PATH}/calculate" hx-target="#${SLUG}-book" hx-swap="innerHTML">Preview voucher</button>
              <button type="submit" class="button primary">Create review voucher in ReAI</button>
            </div>`}
      </form>
      <div id="${SLUG}-book" class="stack-sm">${lines ? renderLines(lines) : reaiCallout({ tone: 'info', body: 'Choose the missing accounts or VAT rates, then preview the voucher.' })}</div>
      ${isSample ? reaiCallout({ tone: 'info', body: `Synthetic ${BRAND} day loaded. Connect to ReAI and fetch a real day to book.` }) : ''}
    `,
  });
}

/** @param {FormData} form @returns {{ day: HiiDay, mapping: AccountMapping[] }} */
function readBookForm(form) {
  const day = /** @type {HiiDay} */ (JSON.parse(String(form.get('dayJson') ?? '{}')));
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day?.date ?? '') || !/^[A-Za-z0-9._-]{1,64}$/.test(day?.businessUnitId ?? '') || !Array.isArray(day.accounts) || day.accounts.length === 0 || day.accounts.length > MAX_ACCOUNTS) throw new HttpError(400, 'Fetch the day from Hii Retail again.');
  if (!day.accounts.every((a) => typeof a.accountId === 'string' && Number.isInteger(a.debitMinor) && Number.isInteger(a.creditMinor) && a.debitMinor >= 0 && a.creditMinor >= 0)) throw new HttpError(400, 'Fetch the day from Hii Retail again.');
  if (day.accounts.reduce((s, a) => s + a.debitMinor - a.creditMinor, 0) !== 0) throw new HttpError(400, 'The day does not balance.');
  const mapping = day.accounts.map((_, i) => ({ reaiAccount: String(form.get(`account_${i}`) ?? '').trim(), treatment: String(form.get(`treatment_${i}`) ?? '').trim() }));
  return { day, mapping };
}

/**
 * Verifies the VAT codes used exist in ReAI with the expected rate and type.
 * @param {import('../../lib/types.d.ts').Env} env @param {{ accessToken: string, tenantId: number }} session @param {HiiLine[]} lines
 */
async function assertVatCodes(env, session, lines) {
  const codes = /** @type {Array<{ code: string, rate: number, amountBasis: string, reverseCharge: boolean, vatType: string }>} */ (
    await reaiRequest(env, '/api/vat-codes', { token: session.accessToken, tenantId: session.tenantId })
  );
  for (const l of lines) {
    if (l.vatCode === '0') continue;
    const c = codes.find((x) => x.code === l.vatCode);
    const ok = c && Math.round(c.rate) === l.vatRate && !c.reverseCharge && c.vatType !== 'input_vat' && (l.vatRate === 0 || (c.amountBasis === 'vat_inclusive' && c.vatType === 'output_vat'));
    if (!ok) throw new HttpError(400, `ReAI VAT code ${l.vatCode} (${l.vatRate}%) is not available as an output VAT code for this company.`);
  }
}

/**
 * Handles /app/hiiretail/* routes.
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
      <section class="app-intro"><p class="eyebrow">RETAIL POS · EXTENDA RETAIL</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE HII RETAIL GENERAL LEDGER API',
          title: 'Fetch one store day',
          body: html`<p class="muted-note">Register an OAuth client in Hii Retail OCMS (https://your-tenant.hiiretail.com/ocms) from a registration template whose roles include the General Ledger permissions gle.general-ledger.aggregations and gle.general-ledger.transactions, or ask Extenda to set it up. The client ID and secret are used only for these requests and are never stored. Only stores on the Hii Retail cloud platform have this API.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="hr-client">OCMS client ID</label><input id="hr-client" name="clientId" type="text" autocomplete="off" required></div>
                <div class="field"><label for="hr-secret">OCMS client secret</label><input id="hr-secret" name="clientSecret" type="password" autocomplete="off" required></div>
                <div class="field"><label for="hr-tenant">Tenant ID (optional, read from the client ID)</label><input id="hr-tenant" name="tenantId" type="text" autocomplete="off"></div>
                <div class="field"><label for="hr-bu">Business unit (store) ID</label><input id="hr-bu" name="businessUnitId" type="text" required placeholder="NO001"></div>
                <div class="field"><label for="hr-date">Business date</label><input id="hr-date" name="date" type="date" required></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from Hii Retail</button>
                <button type="button" class="button secondary" hx-post="${BASE_PATH}/sample" hx-target="#${SLUG}-output" hx-swap="innerHTML">Load sample preview</button>
              </div>
            </form>`,
        })}
        <div id="${SLUG}-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${BASE_PATH}/`, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview(sampleDay(), true));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      return htmlResponse(renderPreview(await fetchApi(creds), false));
    }
    if (pathname === `${BASE_PATH}/calculate`) {
      const { day, mapping } = readBookForm(form);
      return htmlResponse(renderLines(buildVoucher(day, mapping)));
    }
    if (pathname === `${BASE_PATH}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
      if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm that you checked the totals in Hii Retail first.');
      const { day, mapping } = readBookForm(form);
      const lines = buildVoucher(day, mapping);
      await assertVatCodes(env, session, lines);
      const marker = `${BRAND} ${day.businessUnitId} ${day.date}`;
      const existing = /** @type {Array<{ id: number, number: string, description?: string | null }>} */ (await reaiAll(env, '/api/vouchers', { token: session.accessToken, tenantId: session.tenantId, query: { startDate: day.date, endDate: day.date, includeReversed: 'true' } }));
      const dup = existing.find((x) => typeof x.description === 'string' && x.description.startsWith(marker));
      if (dup) return htmlResponse(reaiCallout({ tone: 'warn', title: `Already booked (${dup.number})`, body: html`Duplicate prevented: <a href="${reaiOrigin(env)}/voucher/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${dup.number} ↗</a>. Book later changes to this day as a correction.` }));
      const created = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        token: session.accessToken,
        tenantId: session.tenantId,
        method: 'POST',
        body: {
          date: day.date,
          description: `${marker} General Ledger`.slice(0, 250),
          reviewReason: `${BRAND} General Ledger day imported via apps.reai.no. Check against the General Ledger tool or the exported journal.`,
          postings: pairVoucherRows(lines.map((l) => ({ accountNumber: l.account, postingDate: day.date, currencyCode: company.currencyCode, amount: Number((l.signedMinor / 100).toFixed(2)), vatCode: l.vatCode, description: l.description }))),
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
