// @ts-check
import { fetchJson, isoDate } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ id: string, number: string, credit: boolean, issueDate: string, dueDate: string, customerId: number, customerName: string, companyName: string, email: string, jobs: string, branch: string, netMinor: number, vatMinor: number, ratePct: number, status: string, problem: string }} Invoice
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'servicebridge';
const BRAND = 'GPS Insight Field Service';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'GPS Insight Field Service Invoices to ReAI';
const LEAD = 'Fetch invoices from GPS Insight Field Service Management (formerly ServiceBridge) for a period and import each one into ReAI with its number, due date and VAT, booked to the customer ledger.';
const API = 'https://cloud.servicebridge.com/api/v4.5';
const PAGE_SIZE = 500;
const MAX_PAGES = 10;
const RATES = [25, 15, 12];
const DEFAULT_SALES = /** @type {Record<string, string>} */ ({ 25: '3000', 15: '3010', 12: '3020', 0: '3100' });

/** @type {Invoice[]} */
const SAMPLE = [
  { id: '5001', number: '1042', credit: false, issueDate: '2026-11-03', dueDate: '2026-11-17', customerId: 1, customerName: 'Fjord Eiendom AS', companyName: 'Fjord Eiendom AS', email: '', jobs: 'WO-311', branch: 'Bergen', netMinor: 640000, vatMinor: 160000, ratePct: 25, status: 'Open', problem: '' },
  { id: '5002', number: '1043', credit: false, issueDate: '2026-11-04', dueDate: '2026-11-18', customerId: 2, customerName: 'Kari Nordmann', companyName: '', email: '', jobs: 'WO-312, WO-313', branch: 'Bergen', netMinor: 120000, vatMinor: 18000, ratePct: -1, status: 'Paid', problem: 'Several VAT rates on one invoice' },
];

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');

/**
 * Unwraps the { Success, Error, Data } envelope used by every Public API v4.5 response.
 * @param {any} res
 */
function unwrap(res) {
  if (res?.Success === false) {
    const code = String(res?.Error?.Value ?? '');
    if (code === 'PublicApiDisabled') throw new HttpError(400, 'The Public API is not enabled for this GPS Insight Field Service account. Ask GPS Insight support to enable it.');
    throw new HttpError(400, `${BRAND} API: ${String(res?.Error?.Message ?? code ?? 'request failed')}`);
  }
  return res;
}

/**
 * Logs in with a user ID and password and returns the session key.
 * Swagger: https://cloud.servicebridge.com/api/v4.5 (POST /api/v4.5/Login, LoginRequest { UserId, Password },
 * LoginResponse.Data is the session key passed as `sessionKey` on later calls).
 * @param {string} userId
 * @param {string} password
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function login(userId, password, fetchImpl) {
  if (!userId || !password) throw new HttpError(400, 'Enter the user ID and password of a GPS Insight Field Service user.');
  const res = unwrap(await fetchJson(`${API}/Login`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ UserId: userId, Password: password }) }, BRAND, fetchImpl));
  const key = typeof res?.Data === 'string' ? res.Data : '';
  if (!key) throw new HttpError(400, 'GPS Insight Field Service did not return a session key. Check the user ID and password.');
  return key;
}

/**
 * Maps an InvoiceDto. The Public API has no invoice lines, so one ReAI line carries the subtotal, at the rate that
 * TaxTotal / Subtotal gives (only 25, 15, 12 or 0 %).
 * @param {any} r
 * @returns {Invoice}
 */
export function mapInvoice(r) {
  const net = minor(r?.Subtotal);
  const vat = minor(r?.TaxTotal);
  const total = minor(r?.Total);
  const rate = vat === 0 ? 0 : RATES.find((p) => Math.abs(Math.round((net * p) / 100) - vat) <= 2) ?? -1;
  let problem = '';
  if (r?.Metadata?.IsDeleted) problem = 'Deleted';
  else if (!r?.InvoiceNumber) problem = 'No invoice number';
  else if (net + vat !== total) problem = 'Subtotal and tax do not add up to the total';
  else if (net === 0) problem = 'Zero invoice';
  else if (rate < 0) problem = 'Several VAT rates on one invoice';
  return {
    id: String(r?.Id ?? ''),
    number: String(r?.InvoiceNumber ?? '').trim(),
    credit: total < 0,
    issueDate: day(r?.InvoiceDate),
    dueDate: day(r?.InvoiceDueDate),
    customerId: Number(r?.Customer?.Id ?? 0),
    customerName: String(r?.Customer?.Name ?? '').trim(),
    companyName: String(r?.CompanyName ?? '').trim(),
    email: String(r?.Email ?? '').trim(),
    jobs: (Array.isArray(r?.Jobs) ? r.Jobs : []).map((/** @type {any} */ j) => String(j?.Number ?? '')).filter(Boolean).join(', '),
    branch: String(r?.Branch?.Name ?? '').trim(),
    netMinor: net,
    vatMinor: vat,
    ratePct: rate,
    status: String(r?.Status ?? ''),
    problem,
  };
}

/**
 * Lists invoices dated in the period.
 * Swagger: GET /api/v4.5/Invoices (dateFromFilter, dateToFilter, includeDeleted, page, pageSize max 500; TotalCount, Data).
 * @param {Record<string, string>} creds `userId`, `password`, `from`, `to`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ sessionKey: string, invoices: Invoice[] }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const from = isoDate(creds.from);
  const to = isoDate(creds.to);
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  const sessionKey = await login((creds.userId ?? '').trim(), creds.password ?? '', fetchImpl);
  /** @type {Invoice[]} */ const invoices = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const q = new URLSearchParams({ dateFromFilter: `${from}T00:00:00`, dateToFilter: `${to}T23:59:59`, includeDeleted: 'false', page: String(page), pageSize: String(PAGE_SIZE), sessionKey });
    const res = unwrap(await fetchJson(`${API}/Invoices?${q}`, { headers: { accept: 'application/json' } }, BRAND, fetchImpl));
    /** @type {any[]} */ const data = Array.isArray(res?.Data) ? res.Data : [];
    invoices.push(...data.map(mapInvoice));
    if (data.length < PAGE_SIZE || invoices.length >= Number(res?.TotalCount ?? 0)) return { sessionKey, invoices: invoices.filter((i) => i.issueDate >= from && i.issueDate <= to) };
  }
  throw new HttpError(400, `${BRAND} has more than ${MAX_PAGES * PAGE_SIZE} invoices in this period. Choose a shorter period.`);
}

/** @param {VatCode[]} codes @param {number} ratePct @param {string} zeroVat */
function lineVatCode(codes, ratePct, zeroVat) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0
    ? usable.find((c) => c.vatType === 'output_vat')
    : usable.find((c) => c.vatType === (zeroVat === 'exempt' ? 'exempt' : 'outside_scope')) ?? usable.find((c) => c.vatType === (zeroVat === 'exempt' ? 'outside_scope' : 'exempt'));
  if (!match) throw new HttpError(400, `ReAI has no invoice VAT code for ${ratePct} % in this company.`);
  return match.code;
}

/**
 * Finds the ReAI customer by email, then exact name, or creates it (company when the invoice has a company name).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {Invoice} inv
 */
async function ensureCustomer(env, auth, inv) {
  /** @param {Record<string, string>} query */
  const find = async (query) => /** @type {{ items: Array<{ id: number | null, name?: string | null }> }} */ (await reaiRequest(env, '/api/customers', { ...auth, query: { ...query, pageSize: '20' } })).items;
  const name = (inv.companyName || inv.customerName || `Customer ${inv.customerId}`).slice(0, 75);
  const byEmail = inv.email ? (await find({ email: inv.email }))[0] : undefined;
  if (byEmail?.id) return { id: byEmail.id, created: false };
  const byName = (await find({ name })).find((x) => String(x.name ?? '').trim().toLowerCase() === name.toLowerCase());
  if (byName?.id) return { id: byName.id, created: false };
  const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', {
    ...auth,
    method: 'POST',
    body: { name, privateContact: !inv.companyName, ...(inv.email ? { email: inv.email } : {}), countryCode: 'NO' },
  }));
  return { id: created.id, created: true };
}

/** @param {{ invoices: Invoice[], sessionKey: string, zeroVat: string, account: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  const total = ready.reduce((s, i) => s + i.netMinor + i.vatMinor, 0);
  return reaiCard({
    eyebrow: 'GPS INSIGHT FSM → REAI INVOICES',
    title: `${state.invoices.length} invoices in ${BRAND}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length) })}
        ${reaiMetric({ label: 'Total incl. VAT', value: formatMinor(total) })}
        ${reaiMetric({ label: 'Left to book by hand', value: String(state.invoices.length - ready.length), detail: 'See the reason per row' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th>Jobs</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i, n) => html`<tr id="${SLUG}-row-${n}">
          <td class="mono">${i.issueDate}</td><td class="mono">${i.credit ? 'CN ' : ''}${i.number}</td><td>${i.companyName || i.customerName}</td><td>${i.jobs}</td>
          <td class="num">${formatMinor(i.netMinor)}</td><td class="num">${formatMinor(i.vatMinor)}${i.ratePct >= 0 ? ` (${i.ratePct} %)` : ''}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${n}" hx-swap="outerHTML">
                  <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="sessionKey" value="${state.sessionKey}">
                  <input type="hidden" name="zeroVat" value="${state.zeroVat}"><input type="hidden" name="account" value="${state.account}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">The Public API gives invoice totals but not invoice lines, so each invoice becomes one ReAI line with the subtotal, the VAT from ${BRAND} and the VAT code for the rate. Invoices with several VAT rates must be booked by hand. Amounts are read in the currency of the ReAI company.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: `Sample ${BRAND} invoices loaded. Connect to ReAI and fetch with your login above.` }) : ''}
    `,
  });
}

/**
 * Imports one invoice into ReAI (order + POST /api/invoices/import with one snapshot line, booked).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData} session
 * @param {string} sessionKey
 * @param {string} invoiceId
 * @param {{ zeroVat: string, account: string }} opts
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function importInvoice(env, session, sessionKey, invoiceId, opts, fetchImpl = fetch) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const company = session.tenants.find((t) => t.id === session.tenantId);
  const currency = company?.currencyCode ?? 'NOK';
  const res = unwrap(await fetchJson(`${API}/Invoices/${encodeURIComponent(invoiceId)}?${new URLSearchParams({ sessionKey })}`, { headers: { accept: 'application/json' } }, BRAND, fetchImpl));
  const inv = mapInvoice(res?.Data);
  if (inv.problem) throw new HttpError(400, `Invoice ${inv.number || invoiceId}: ${inv.problem}.`);
  const externalReference = `servicebridge-${inv.id}`;
  const existing = /** @type {{ items: Array<{ id: number | null, customerId?: number | null, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { already: true, id: dup.invoiceId, number: String(dup.invoiceNumber ?? inv.number), createdCustomer: false };
  const [codes, accounts] = await Promise.all([
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } })),
    /** @type {Promise<Array<{ accountNumber: string }>>} */ (reaiRequest(env, '/api/chart-of-accounts/accounts', { ...auth, query: { accountNumberPrefix: '3', limit: '500' } })),
  ]);
  const accountNumber = /^3[0-9]{3}$/.test(opts.account) ? opts.account : DEFAULT_SALES[String(inv.ratePct)] ?? '3000';
  if (!accounts.some((a) => a.accountNumber === accountNumber)) throw new HttpError(400, `Sales account ${accountNumber} does not exist in ReAI. Create it first.`);
  const vatCode = lineVatCode(codes, inv.ratePct, opts.zeroVat);
  const sign = inv.credit ? -1 : 1;
  const itemName = `${inv.credit ? 'Credit' : 'Service'} invoice ${inv.number}${inv.jobs ? `, jobs ${inv.jobs}` : ''}`.slice(0, 255);
  const line = { itemName, quantity: sign, unitPrice: Math.abs(inv.netMinor) / 100, vatCode };
  const dueDays = !inv.credit && inv.dueDate ? Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000)) : 0;
  let createdCustomer = false;
  /** @type {number} */ let orderId;
  /** @type {number} */ let customerId;
  if (dup?.id && dup.customerId) {
    orderId = dup.id;
    customerId = dup.customerId;
  } else {
    const customer = await ensureCustomer(env, auth, inv);
    createdCustomer = customer.created;
    customerId = customer.id;
    orderId = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
      ...auth,
      method: 'POST',
      body: { customerId, currencyCode: currency, daysUntilDue: dueDays, issueDate: inv.issueDate, orderDate: inv.issueDate, externalReference, sendEhf: false, comment: `GPS Insight Field Service invoice ${inv.number}${inv.branch ? ` · ${inv.branch}` : ''}`.slice(0, 500), orderLines: [line] },
    })).id;
  }
  const imported = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: 'servicebridge',
      sourceInstance: 'cloud.servicebridge.com',
      externalId: inv.id,
      number: inv.number,
      customerId,
      issueDate: inv.issueDate,
      ...(inv.credit ? {} : { dueDate: inv.dueDate || inv.issueDate }),
      accounting: 'book',
      automaticRemindersEnabled: false,
      orderId,
      snapshotLines: [{ orderId, itemName, quantity: sign, unitPrice: line.unitPrice, netAmount: inv.netMinor / 100, taxAmount: inv.vatMinor / 100, vatCode, accountNumber }],
    },
  }));
  return { already: false, id: imported.id, number: imported.number, createdCustomer };
}

/**
 * Handles /app/servicebridge/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE_PATH && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE_PATH}/`, request.url), 301);
  if (pathname === `${BASE_PATH}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const today = new Date().toISOString().slice(0, 10);
    const body = html`
      <section class="app-intro"><p class="eyebrow">FIELD SERVICE</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE PUBLIC API V4.5',
          title: 'Fetch invoices',
          body: html`<p class="muted-note">Use the user ID and password of a ${BRAND} user who can see invoices. If the API answers that the Public API is disabled, ask GPS Insight support to enable it for your account. The password is used once to get a session key and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="sb-user">User ID</label><input id="sb-user" name="userId" required autocomplete="off"></div>
                <div class="field"><label for="sb-pass">Password</label><input id="sb-pass" name="password" type="password" required autocomplete="off"></div>
                <div class="field"><label for="sb-from">Invoice date from</label><input id="sb-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="sb-to">Invoice date to</label><input id="sb-to" name="to" type="date" value="${today}" required></div>
                <div class="field"><label for="sb-acc">Sales account (optional)</label><input id="sb-acc" name="account" inputmode="numeric" placeholder="By VAT rate: 3000, 3010, 3020, 3100"></div>
                <div class="field"><label for="sb-zero">VAT code for 0 % invoices</label><select id="sb-zero" name="zeroVat"><option value="exempt">Zero rated (fritatt)</option><option value="outside">Outside the VAT Act (unntatt)</option></select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch invoices</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, sessionKey: '', zeroVat: 'exempt', account: '', isSample: true }));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const fields = {};
    for (const [k, v] of form.entries()) fields[k] = String(v);
    const zeroVat = fields.zeroVat === 'outside' ? 'outside' : 'exempt';
    const account = /^3[0-9]{3}$/.test((fields.account ?? '').trim()) ? (fields.account ?? '').trim() : '';
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const { sessionKey, invoices } = await fetchApi(fields);
      if (invoices.length === 0) throw new HttpError(400, `${BRAND} has no invoices dated in this period.`);
      return htmlResponse(renderPreview({ invoices, sessionKey, zeroVat, account, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const invoiceId = (fields.invoiceId ?? '').trim();
      const sessionKey = (fields.sessionKey ?? '').trim();
      if (!/^[0-9]+$/.test(invoiceId) || !sessionKey) throw new HttpError(400, 'Fetch the invoices again.');
      const r = await importInvoice(env, session, sessionKey, invoiceId, { zeroVat, account });
      const link = html`<a href="${reaiOrigin(env)}/invoice/${r.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Invoice ${r.number} ↗</a>`;
      return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: r.already ? 'Already in ReAI' : 'Imported and booked', tone: r.already ? 'warn' : 'success' })} ${link}${r.createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
