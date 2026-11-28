// @ts-check
import { pairVoucherRows } from '../../lib/voucher-rows.js';
import { fetchJson, num } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { currentMonthIso, formatMinor, monthBounds } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * One review voucher line. signedMinor is in minor units of the voucher currency: positive debit, negative credit.
 * Revenue lines carry the gross amount with a vat_inclusive ReAI output VAT code, so ReAI splits net and VAT.
 * @typedef {{ date: string, account: string, vatCode: string, vatRate: number, description: string, signedMinor: number }} SalesLine
 * @typedef {{ kind: 'Invoice' | 'Credit note', number: string, date: string, buyer: string, problem: string }} DocProblem
 * @typedef {{ date: string, invoices: number, creditNotes: number, receivableMinor: number, vatMinor: number }} DaySummary
 * @typedef {{ month: string, lastDay: string, currency: string, organizationId: string, seller: string, invoices: number, creditNotes: number, vatMinor: number, receivableMinor: number, days: DaySummary[], problems: DocProblem[], lines: SalesLine[] }} SalesVoucher
 * @typedef {{ value?: unknown, currency?: unknown }} IsAmount
 * @typedef {{ taxAmount?: IsAmount, taxableAmount?: IsAmount, taxGroup?: { name?: string, percent?: unknown } }} IsTaxTotal
 * @typedef {{ name?: string, id?: { type?: string, value?: string } }} IsParty
 * @typedef {{ id?: string, number?: unknown, issuedOn?: string | null, state?: string, seller?: IsParty, buyer?: IsParty, taxTotals?: IsTaxTotal[], taxInclusiveAmount?: IsAmount, payableAmount?: IsAmount }} IsDocument
 */

const SLUG = 'infosoft';
const BRAND = 'INFO-Subscription';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'INFO-Subscription Sales to ReAI';
const LEAD = 'Fetch the invoices and credit notes issued in INFO-Subscription for one month and create one balanced review voucher in ReAI: receivables against sales by VAT rate, dated per issue day.';
const API = 'https://api.info-subscription.com';
const TOKEN_URL = 'https://prodlogins4.b2clogin.com/prodlogins4.onmicrosoft.com/B2C_1A_V2SIGNIN/oauth2/v2.0/token';
const SCOPE = 'https://prodlogins4.onmicrosoft.com/api/.default';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Receivables stay in INFO-Subscription's subscriber ledger, so the voucher uses a clearing receivable, not the ReAI customer subledger (1500). */
const RECEIVABLE = '1570';
const ROUNDING = '7790';

/** Norwegian output VAT: rate → ReAI VAT code and revenue account (NS 4102). 0% is zero-rated sales such as newspapers (code 5). */
const VAT_MAP = /** @type {Record<number, { code: string, account: string, label: string }>} */ ({
  25: { code: '3', account: '3000', label: 'Sales 25% VAT' },
  15: { code: '31', account: '3010', label: 'Sales 15% VAT' },
  12: { code: '33', account: '3020', label: 'Sales 12% VAT' },
  0: { code: '5', account: '3100', label: 'Sales 0% VAT (zero-rated)' },
});

/** @param {IsAmount | undefined} a */
const minor = (a) => Math.round(num(a?.value) * 100);

/** @param {string} isoDay @param {number} days */
function shiftDays(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** @param {unknown} iso @returns {string} Calendar day in Norwegian time, or '' when unparseable. */
function osloDay(iso) {
  const d = new Date(String(iso ?? ''));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
}

/**
 * Aggregates issued invoices and credit notes into one review voucher, postings dated per issue day.
 * Credit notes are booked with the opposite sign of the invoice, whichever sign the API returns.
 * @param {{ invoices: IsDocument[], creditNotes: IsDocument[], month: string, currency: string, organizationId?: string }} input
 * @returns {SalesVoucher}
 */
export function buildVoucher(input) {
  const bounds = monthBounds(input.month);
  const currency = input.currency.toUpperCase();
  /** @type {Map<string, SalesLine>} */
  const byKey = new Map();
  /** @type {Map<string, DaySummary>} */
  const days = new Map();
  /** @type {DocProblem[]} */
  const problems = [];
  /** @type {Set<string>} */
  const sellers = new Set();
  let invoices = 0;
  let creditNotes = 0;
  let vatTotal = 0;
  let receivableTotal = 0;
  /** @param {string} date @param {string} account @param {string} vatCode @param {number} vatRate @param {string} description @param {number} signedMinor */
  const add = (date, account, vatCode, vatRate, description, signedMinor) => {
    if (signedMinor === 0) return;
    const key = `${date}|${account}|${vatCode}`;
    const line = byKey.get(key);
    if (line) line.signedMinor += signedMinor;
    else byKey.set(key, { date, account, vatCode, vatRate, description, signedMinor });
  };
  for (const [kind, docs] of /** @type {const} */ ([['Invoice', input.invoices], ['Credit note', input.creditNotes]])) {
    for (const doc of docs) {
      const date = osloDay(doc.issuedOn);
      if (!date || date < bounds.start || date > bounds.lastDay) continue;
      if (kind === 'Invoice' && doc.state === 'Open') continue;
      const number = String(doc.number ?? doc.id ?? '');
      const buyer = String(doc.buyer?.name ?? '').trim();
      /** @param {string} problem */
      const fail = (problem) => problems.push({ kind, number, date, buyer, problem });
      const payable = minor(doc.payableAmount);
      const inclusive = minor(doc.taxInclusiveAmount);
      const docCurrency = String(doc.payableAmount?.currency ?? doc.taxInclusiveAmount?.currency ?? '').toUpperCase();
      if (docCurrency !== currency) { fail(`Currency ${docCurrency || 'missing'}, the ReAI company uses ${currency}`); continue; }
      const totals = Array.isArray(doc.taxTotals) ? doc.taxTotals : [];
      if (totals.length === 0 && inclusive !== 0) { fail('No VAT totals on the document'); continue; }
      /** @type {Array<{ rate: number, grossMinor: number, vatMinor: number }>} */
      const groups = [];
      let bad = '';
      for (const t of totals) {
        const rate = Math.round(num(t.taxGroup?.percent) * 100) / 100;
        if (!VAT_MAP[rate]) { bad = `VAT rate ${rate}% is not a Norwegian output VAT rate`; break; }
        const vat = minor(t.taxAmount);
        groups.push({ rate, grossMinor: minor(t.taxableAmount) + vat, vatMinor: vat });
      }
      if (bad) { fail(bad); continue; }
      const gross = groups.reduce((s, g) => s + g.grossMinor, 0);
      if (Math.abs(gross - inclusive) > groups.length) { fail('VAT totals do not add up to the amount including VAT'); continue; }
      if (Math.abs(payable - inclusive) > 100) { fail('Payable amount differs from the amount including VAT by more than 1.00'); continue; }
      // Normalise each document to its own sign, then book invoices as debit receivable / credit sales and
      // credit notes the reverse, whichever sign the API uses for credit notes.
      const ds = (payable !== 0 ? Math.sign(payable) : Math.sign(inclusive)) || 1;
      const f = kind === 'Invoice' ? 1 : -1;
      const receivable = f * payable * ds;
      add(date, RECEIVABLE, '0', 0, `${BRAND} receivables ${date}`, receivable);
      for (const g of groups) {
        const vat = /** @type {{ code: string, account: string, label: string }} */ (VAT_MAP[g.rate]);
        add(date, vat.account, vat.code, g.rate, `${BRAND} ${vat.label} ${date}`, -f * g.grossMinor * ds);
      }
      const rounding = (payable - gross) * ds;
      if (rounding !== 0) add(date, ROUNDING, '0', 0, `${BRAND} rounding ${date}`, -f * rounding);
      const docVat = f * ds * groups.reduce((s, g) => s + g.vatMinor, 0);
      vatTotal += docVat;
      receivableTotal += receivable;
      if (kind === 'Invoice') invoices += 1;
      else creditNotes += 1;
      const seller = String(doc.seller?.id?.value ?? doc.seller?.name ?? '').trim();
      if (seller) sellers.add(seller);
      const day = days.get(date) ?? { date, invoices: 0, creditNotes: 0, receivableMinor: 0, vatMinor: 0 };
      if (kind === 'Invoice') day.invoices += 1;
      else day.creditNotes += 1;
      day.receivableMinor += receivable;
      day.vatMinor += docVat;
      days.set(date, day);
    }
  }
  if (sellers.size > 1 && !input.organizationId) {
    throw new HttpError(400, `${BRAND} returned documents from several selling organizations (${[...sellers].join(', ')}). Enter the organization ID for the company you book in ReAI.`);
  }
  const lines = [...byKey.values()].filter((l) => l.signedMinor !== 0).sort((a, b) => a.date.localeCompare(b.date) || b.signedMinor - a.signedMinor);
  return {
    month: bounds.month,
    lastDay: bounds.lastDay,
    currency,
    organizationId: input.organizationId ?? '',
    seller: [...sellers][0] ?? '',
    invoices,
    creditNotes,
    vatMinor: vatTotal,
    receivableMinor: receivableTotal,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    problems,
    lines,
  };
}

/**
 * Fetches the invoices and credit notes issued in one month from the INFO-Subscription API.
 * Docs:
 * - https://docs.info-subscription.com/en/latest/general/auth.html (client_credentials on ADB2C, token URL and scope)
 * - https://docs.info-subscription.com/en/latest/general/getting-started.html (base URL, S4-TenantId header)
 * - https://api.info-subscription.com/swagger/latest/swagger.json (GET /invoice and GET /creditnote with
 *   MinimumIssuedOn/MaximumIssuedOn, State, OrganizationId; plain arrays, no paging)
 * @param {Record<string, string>} creds `clientId`, `clientSecret`, `tenantId`, optional `organizationId`, `month` (YYYY-MM), `currency`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<SalesVoucher>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const clientId = (creds.clientId ?? '').trim();
  const clientSecret = (creds.clientSecret ?? '').trim();
  const tenantId = (creds.tenantId ?? '').trim();
  const organizationId = (creds.organizationId ?? '').trim();
  if (!clientId || !clientSecret) throw new HttpError(400, 'Enter the INFO-Subscription client ID and client secret.');
  if (!UUID_RE.test(tenantId)) throw new HttpError(400, 'Enter the INFO-Subscription tenant ID (a GUID).');
  if (organizationId && !UUID_RE.test(organizationId)) throw new HttpError(400, 'The organization ID must be a GUID, or leave it empty.');
  const bounds = monthBounds((creds.month ?? '').trim());
  const currency = (creds.currency ?? 'NOK').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Choose a ReAI company with a valid currency.');

  const tok = await fetchJson(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, scope: SCOPE }).toString(),
    },
    BRAND,
    fetchImpl,
  );
  const accessToken = typeof tok?.access_token === 'string' ? tok.access_token : '';
  if (!accessToken) throw new HttpError(400, `${BRAND} did not return an access token.`);
  const headers = { authorization: `Bearer ${accessToken}`, 'S4-TenantId': tenantId, accept: 'application/json' };

  // Issue times are filtered a day wider in UTC and then on the Oslo calendar day.
  const query = new URLSearchParams({ MinimumIssuedOn: `${shiftDays(bounds.start, -1)}T00:00:00Z`, MaximumIssuedOn: `${shiftDays(bounds.end, 1)}T00:00:00Z` });
  if (organizationId) query.set('OrganizationId', organizationId);
  const invoiceQuery = new URLSearchParams(query);
  invoiceQuery.set('State', 'Issued,Credited,Paid,WrittenOff');
  const [invoices, creditNotes] = await Promise.all([
    fetchJson(`${API}/invoice?${invoiceQuery}`, { headers }, BRAND, fetchImpl),
    fetchJson(`${API}/creditnote?${query}`, { headers }, BRAND, fetchImpl),
  ]);
  return buildVoucher({
    invoices: Array.isArray(invoices) ? invoices : [],
    creditNotes: Array.isArray(creditNotes) ? creditNotes : [],
    month: bounds.month,
    currency,
    organizationId,
  });
}

/** @param {number} n @param {string} d @param {string} buyer @param {Array<[number, number, number]>} groups rate, taxable, tax */
function sampleDoc(n, d, buyer, groups) {
  const taxable = groups.reduce((s, g) => s + g[1], 0);
  const tax = groups.reduce((s, g) => s + g[2], 0);
  /** @param {number} v */
  const amt = (v) => ({ value: v, currency: 'NOK' });
  return /** @type {IsDocument} */ ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    number: n,
    issuedOn: `${d}T06:00:00Z`,
    state: 'Issued',
    seller: { name: 'Fjordavisa AS', id: { type: 'ORGNR', value: '999999999' } },
    buyer: { name: buyer },
    taxTotals: groups.map(([rate, tb, tx]) => ({ taxGroup: { name: `VAT ${rate}`, percent: rate }, taxableAmount: amt(tb), taxAmount: amt(tx) })),
    taxInclusiveAmount: amt(taxable + tax),
    payableAmount: amt(taxable + tax),
  });
}

/** @returns {SalesVoucher} */
function sampleVoucher() {
  return buildVoucher({
    month: '2026-10',
    currency: 'NOK',
    invoices: [
      sampleDoc(10501, '2026-10-01', 'Kari Nordmann', [[0, 399, 0]]),
      sampleDoc(10502, '2026-10-01', 'Ola Hansen', [[0, 399, 0], [25, 80, 20]]),
      sampleDoc(10503, '2026-10-15', 'Fjellet Barnehage SA', [[25, 1596, 399]]),
    ],
    creditNotes: [sampleDoc(901, '2026-10-20', 'Kari Nordmann', [[0, 199.5, 0]])],
  });
}

/** @param {SalesVoucher} v @param {boolean} isSample @param {boolean} bookable */
function renderPreview(v, isSample, bookable) {
  const debit = v.lines.filter((l) => l.signedMinor > 0).reduce((s, l) => s + l.signedMinor, 0);
  const credit = v.lines.filter((l) => l.signedMinor < 0).reduce((s, l) => s - l.signedMinor, 0);
  const balanced = debit === credit && debit > 0;
  const blocked = v.problems.length > 0;
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} → REAI REVIEW VOUCHER`,
    title: `${v.month} · sales`,
    badge: isSample
      ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' })
      : blocked
        ? reaiBadge({ text: `${v.problems.length} to check`, tone: 'warn' })
        : balanced ? reaiBadge({ text: 'Balanced (0.00 diff)', tone: 'success' }) : reaiBadge({ text: 'Nothing to book', tone: 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Documents', value: `${v.invoices} / ${v.creditNotes}`, detail: 'Invoices / credit notes issued in the month' })}
        ${reaiMetric({ label: 'Receivables (net of credits)', value: `${formatMinor(v.receivableMinor)} ${v.currency}`, detail: `Account ${RECEIVABLE}` })}
        ${reaiMetric({ label: 'Output VAT (INFO-Subscription)', value: `${formatMinor(v.vatMinor)} ${v.currency}`, detail: 'ReAI calculates VAT from the VAT code' })}
      </div>
      ${v.days.length > 0
        ? html`<div class="table-wrap"><table class="data-table">
            <thead><tr><th>Issue day</th><th class="num">Invoices</th><th class="num">Credit notes</th><th class="num">Receivable</th><th class="num">VAT</th></tr></thead>
            <tbody>${v.days.map((d) => html`<tr><td class="mono">${d.date}</td><td class="num">${d.invoices}</td><td class="num">${d.creditNotes}</td><td class="num">${formatMinor(d.receivableMinor)}</td><td class="num">${formatMinor(d.vatMinor)}</td></tr>`)}</tbody>
          </table></div>
          <details><summary>Voucher postings</summary><div class="table-wrap"><table class="data-table">
            <thead><tr><th>Date</th><th>Account</th><th>VAT code</th><th>Posting</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>${v.lines.map((l) => html`<tr><td class="mono">${l.date}</td><td class="mono">${l.account}</td><td class="mono">${l.vatCode}</td><td>${l.description}</td><td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td></tr>`)}</tbody>
          </table></div></details>`
        : reaiCallout({ tone: 'info', body: `${BRAND} returned no issued ${v.currency} invoices or credit notes for ${v.month}.` })}
      ${blocked
        ? html`${reaiCallout({ tone: 'warn', title: 'Documents that cannot be booked', body: 'Fix or book these documents manually. The voucher is only created when every document in the month can be booked.' })}
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>Type</th><th>Number</th><th>Issued</th><th>Buyer</th><th>Problem</th></tr></thead>
            <tbody>${v.problems.map((p) => html`<tr><td>${p.kind}</td><td class="mono">${p.number}</td><td class="mono">${p.date}</td><td>${p.buyer}</td><td>${reaiBadge({ text: p.problem, tone: 'warn' })}</td></tr>`)}</tbody>
          </table></div>`
        : ''}
      ${isSample
        ? reaiCallout({ tone: 'info', body: `Synthetic ${BRAND} invoices loaded. Connect to ReAI and fetch a completed month to book.` })
        : balanced && !blocked && bookable
          ? html`<form class="stack-sm confirm-box" hx-post="${BASE_PATH}/book" hx-target="#${SLUG}-book" hx-swap="innerHTML">
              <input type="hidden" name="voucherJson" value="${JSON.stringify({ month: v.month, lastDay: v.lastDay, currency: v.currency, organizationId: v.organizationId, invoices: v.invoices, creditNotes: v.creditNotes, lines: v.lines })}">
              <label class="check-row"><input type="checkbox" name="confirm" required> I checked these totals against the invoice journal in ${BRAND}.</label>
              <div><button type="submit" class="button primary">Create review voucher in ReAI</button></div>
            </form><div id="${SLUG}-book" class="stack-sm"></div>`
          : balanced && !blocked
            ? reaiCallout({ tone: 'info', body: 'Booking opens once the month has ended, so the voucher covers the whole month.' })
            : ''}
    `,
  });
}

/**
 * Verifies the VAT codes used exist in ReAI with the expected rate and gross (vat_inclusive) basis.
 * @param {import('../../lib/types.d.ts').Env} env @param {{ accessToken: string, tenantId: number }} session @param {SalesLine[]} lines
 */
async function assertVatCodes(env, session, lines) {
  const codes = /** @type {Array<{ code: string, rate: number, amountBasis: string, reverseCharge: boolean }>} */ (
    await reaiRequest(env, '/api/vat-codes', { token: session.accessToken, tenantId: session.tenantId })
  );
  for (const l of lines) {
    if (l.vatCode === '0') continue;
    const c = codes.find((x) => x.code === l.vatCode);
    if (!c || Math.round(c.rate) !== l.vatRate || c.reverseCharge || (l.vatRate > 0 && c.amountBasis !== 'vat_inclusive')) {
      throw new HttpError(400, `ReAI VAT code ${l.vatCode} (${l.vatRate}%) is not available as a gross output VAT code for this company.`);
    }
  }
}

/** @param {string} month */
function monthEnded(month) {
  return monthBounds(month).lastDay < new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
}

/**
 * Handles /app/infosoft/* routes.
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
      <section class="app-intro"><p class="eyebrow">SUBSCRIPTIONS & PUBLISHING</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE INFO-SUBSCRIPTION API',
          title: 'Fetch a month of invoices',
          body: html`<p class="muted-note">Infosoft support (support@infosoft.no) issues API client credentials (client ID and secret) and gives you the tenant ID. Ask for read access to invoices and credit notes. The organization ID is only needed when the tenant has several selling organizations. Credentials are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="is-client">Client ID</label><input id="is-client" name="clientId" type="text" autocomplete="off" required></div>
                <div class="field"><label for="is-secret">Client secret</label><input id="is-secret" name="clientSecret" type="password" autocomplete="off" required></div>
                <div class="field"><label for="is-tenant">Tenant ID</label><input id="is-tenant" name="tenantId" type="text" autocomplete="off" required placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></div>
                <div class="field"><label for="is-org">Organization ID (optional)</label><input id="is-org" name="organizationId" type="text" autocomplete="off" placeholder="Only for several organizations"></div>
                <div class="field"><label for="is-month">Issue month</label><input id="is-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${currentMonthIso()}" required placeholder="YYYY-MM"></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from ${BRAND}</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview(sampleVoucher(), true, false));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const session = await readSession(env, request);
      const company = session?.tenants.find((t) => t.id === session.tenantId);
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, val] of form.entries()) creds[k] = String(val);
      creds.currency = company?.currencyCode ?? 'NOK';
      const v = await fetchApi(creds);
      return htmlResponse(renderPreview(v, false, Boolean(company) && monthEnded(v.month)));
    }
    if (pathname === `${BASE_PATH}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
      if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm that you checked the totals first.');
      const v = /** @type {{ month: string, lastDay: string, currency: string, organizationId: string, invoices: number, creditNotes: number, lines: SalesLine[] }} */ (JSON.parse(String(form.get('voucherJson') ?? '{}')));
      const bounds = monthBounds(String(v.month ?? ''));
      if (!monthEnded(bounds.month)) throw new HttpError(400, 'Book the month once it has ended.');
      if (v.currency !== company.currencyCode) throw new HttpError(400, `The voucher is in ${v.currency}, the ReAI company uses ${company.currencyCode}. Fetch again.`);
      if (!Array.isArray(v.lines) || v.lines.length === 0) throw new HttpError(400, 'Invalid voucher.');
      const valid = v.lines.every((l) => /^[0-9]{4}$/.test(l.account) && /^[0-9]{1,2}$/.test(l.vatCode) && Number.isInteger(l.signedMinor) && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(l.date) && l.date >= bounds.start && l.date <= bounds.lastDay && VAT_MAP[l.vatRate] !== undefined);
      if (!valid) throw new HttpError(400, 'Invalid voucher line.');
      if (v.lines.reduce((s, l) => s + l.signedMinor, 0) !== 0) throw new HttpError(400, 'Voucher must balance to 0.00.');
      await assertVatCodes(env, session, v.lines);
      const marker = `${BRAND} sales ${bounds.month}${v.organizationId ? ` org ${v.organizationId.slice(0, 8)}` : ''}`;
      const existing = /** @type {Array<{ id: number, number: string, description?: string | null }>} */ (await reaiAll(env, '/api/vouchers', { token: session.accessToken, tenantId: session.tenantId, query: { startDate: bounds.lastDay, endDate: bounds.lastDay, includeReversed: 'true' }, maxPages: 5 }));
      const dup = existing.find((x) => typeof x.description === 'string' && x.description.startsWith(marker));
      if (dup) return htmlResponse(reaiCallout({ tone: 'warn', title: `Already booked (${dup.number})`, body: html`Duplicate prevented: <a href="${reaiOrigin(env)}/voucher/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${dup.number} ↗</a>.` }));
      const created = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        token: session.accessToken,
        tenantId: session.tenantId,
        method: 'POST',
        body: {
          date: bounds.lastDay,
          description: `${marker} (${v.invoices} invoices, ${v.creditNotes} credit notes)`.slice(0, 250),
          reviewReason: `${BRAND} invoices and credit notes imported via apps.reai.no. Check against the invoice journal in ${BRAND}.`,
          postings: pairVoucherRows(v.lines.map((l) => ({ accountNumber: l.account, postingDate: l.date, currencyCode: v.currency, amount: Number((l.signedMinor / 100).toFixed(2)), vatCode: l.vatCode, description: l.description }))),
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
