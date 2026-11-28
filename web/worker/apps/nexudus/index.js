// @ts-check
import { fetchJson, isoDate } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, netMinor: number, vatMinor: number, ratePct: number, account: string }} InvoiceLine
 * @typedef {{ name: string, orgnr: string, email: string, address: string, address2: string, zip: string, city: string, countryCode: string }} InvoiceCustomer
 * @typedef {{ id: string, number: string, credit: boolean, issueDate: string, dueDate: string, currency: string, customerName: string, location: string, netMinor: number, vatMinor: number, roundingMinor: number, kid: string, customer: InvoiceCustomer, lines: InvoiceLine[], problem: string }} Invoice
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'nexudus';
const BRAND = 'Nexudus';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Nexudus Invoices to ReAI';
const LEAD = 'Fetch issued Nexudus invoices and credit notes for a period and import each one into ReAI with its original number, lines and VAT, booked to the customer ledger.';
const API = 'https://spaces.nexudus.com/api';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const MAX_LINES = 30;
const DEFAULT_SALES = /** @type {Record<string, string>} */ ({ 25: '3000', 15: '3010', 12: '3020', 0: '3100' });
const STANDARD_RATES = [25, 15, 12, 0];

/** @type {Invoice[]} */
const SAMPLE = [
  {
    id: '87654321', number: 'INV-1042', credit: false, issueDate: '2026-11-01', dueDate: '2026-11-15', currency: 'NOK', customerName: 'Fjord Analyse AS', location: 'Kontorfellesskap Bergen', netMinor: 800000, vatMinor: 0, roundingMinor: 0, kid: '',
    customer: { name: 'Fjord Analyse AS', orgnr: '', email: '', address: '', address2: '', zip: '', city: '', countryCode: 'NO' },
    lines: [{ itemName: 'Fast plass, november', quantity: 1, unitPrice: 8000, netMinor: 800000, vatMinor: 0, ratePct: 0, account: '' }], problem: '',
  },
  {
    id: '87654322', number: 'INV-1043', credit: false, issueDate: '2026-11-02', dueDate: '2026-11-16', currency: 'NOK', customerName: 'Nordlys Media AS', location: 'Kontorfellesskap Bergen', netMinor: 120000, vatMinor: 30000, roundingMinor: 0, kid: '',
    customer: { name: 'Nordlys Media AS', orgnr: '', email: '', address: '', address2: '', zip: '', city: '', countryCode: 'NO' },
    lines: [{ itemName: 'Møterom, 4 timer', quantity: 4, unitPrice: 300, netMinor: 120000, vatMinor: 30000, ratePct: 25, account: '' }], problem: '',
  },
];

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');

/** @param {string} token */
function headers(token) {
  return { authorization: `Bearer ${token}`, accept: 'application/json' };
}

/**
 * Exchanges an administrator's email and password (and TOTP code when 2FA is on) for a bearer token.
 * Docs: https://learn.nexudus.com/rest-api/authentication (POST /api/token, grant_type=password, form encoded).
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function login(creds, fetchImpl) {
  const username = (creds.username ?? '').trim();
  const password = creds.password ?? '';
  const totp = (creds.totp ?? '').replace(/\s+/g, '');
  if (!username || !password) throw new HttpError(400, 'Enter the email and password of a Nexudus administrator.');
  const body = new URLSearchParams({ grant_type: 'password', username, password, ...(totp ? { totp } : {}) });
  const res = await fetchJson(`${API}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() }, BRAND, fetchImpl);
  const token = typeof res?.access_token === 'string' ? res.access_token : '';
  if (!token) throw new HttpError(400, 'Nexudus did not return an access token. Check the email, password and 2FA code.');
  return token;
}

/**
 * Maps a CoworkerInvoice record (Search or Get one) to an import candidate; lines are added separately.
 * @param {any} r
 * @returns {Invoice}
 */
export function mapInvoice(r) {
  const credit = Boolean(r?.CreditNote);
  const total = minor(r?.TotalAmount);
  const sign = credit && total > 0 ? -1 : 1;
  const vat = sign * minor(r?.TaxAmount);
  let problem = '';
  if (r?.Draft) problem = 'Draft';
  else if (r?.Void) problem = 'Voided';
  else if (r?.WaitingForInvoiceNumber || !r?.InvoiceNumber) problem = 'No invoice number yet';
  else if (!/^[A-Z]{3}$/.test(String(r?.CurrencyCode ?? '').toUpperCase())) problem = 'Invoice has no currency';
  const country = String(r?.BillToCountryTwoDigitsCode ?? '').trim().toUpperCase();
  const reference = String(r?.PaymentReference ?? '').trim();
  return {
    id: String(r?.Id ?? ''),
    number: String(r?.InvoiceNumber ?? '').trim(),
    credit: credit || sign * total < 0,
    issueDate: day(r?.CreatedOnLocal) || day(r?.CreatedOn),
    dueDate: day(r?.DueDateLocal) || day(r?.DueDate),
    currency: String(r?.CurrencyCode ?? '').toUpperCase(),
    customerName: String(r?.BillToName || r?.CoworkerCompanyName || r?.CoworkerFullName || '').trim(),
    location: String(r?.BusinessName ?? '').trim(),
    netMinor: sign * total - vat,
    vatMinor: vat,
    roundingMinor: 0,
    kid: /^[0-9]{2,25}$/.test(reference) ? reference : '',
    customer: {
      name: String(r?.BillToName || r?.CoworkerCompanyName || r?.CoworkerFullName || 'Nexudus customer').trim().slice(0, 75),
      orgnr: extractNorwegianOrg(String(r?.BillToTaxIDNumber ?? '')),
      email: String(r?.CoworkerBillingEmail ?? '').trim(),
      address: String(r?.BillToAddress ?? '').trim().split(/\r?\n/)[0] ?? '',
      address2: '',
      zip: String(r?.BillToPostCode ?? '').trim(),
      city: String(r?.BillToCity ?? '').trim(),
      countryCode: /^[A-Z]{2}$/.test(country) ? country : '',
    },
    lines: [],
    problem,
  };
}

/**
 * Lists issued invoices created in the period (one location or all).
 * Docs: https://learn.nexudus.com/rest-api/billing/get-coworkerinvoices (page, size, CoworkerInvoice_* filters,
 * from_/to_CoworkerInvoice_CreatedOn range filters; Records, HasNextPage).
 * @param {Record<string, string>} creds `username`, `password`, `totp`, `from`, `to`, `location`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ token: string, invoices: Invoice[] }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const from = isoDate(creds.from);
  const to = isoDate(creds.to);
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  const token = await login(creds, fetchImpl);
  const location = (creds.location ?? '').trim();
  if (location && !/^[0-9]+$/.test(location)) throw new HttpError(400, 'Enter the location as its numeric Nexudus ID, or leave it empty.');
  /** @type {Invoice[]} */ const invoices = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const q = new URLSearchParams({
      page: String(page),
      size: String(PAGE_SIZE),
      orderBy: 'CreatedOn',
      dir: '0',
      CoworkerInvoice_Draft: 'false',
      CoworkerInvoice_Void: 'false',
      from_CoworkerInvoice_CreatedOn: `${from}T00:00:00`,
      to_CoworkerInvoice_CreatedOn: `${to}T23:59:59`,
      ...(location ? { CoworkerInvoice_Business: location } : {}),
    });
    const res = await fetchJson(`${API}/billing/coworkerinvoices?${q}`, { headers: headers(token) }, BRAND, fetchImpl);
    /** @type {any[]} */ const records = Array.isArray(res?.Records) ? res.Records : [];
    invoices.push(...records.map(mapInvoice));
    if (!res?.HasNextPage || records.length === 0) return { token, invoices };
  }
  throw new HttpError(400, `Nexudus has more than ${MAX_PAGES * PAGE_SIZE} invoices in this period. Choose a shorter period or one location.`);
}

/**
 * Reads the lines of one invoice. The search returns lines without TaxAmount and TaxRate, so when the invoice VAT
 * does not follow from a single rate, each line is read in full (at most MAX_LINES).
 * Docs: https://learn.nexudus.com/rest-api/billing/get-coworkerinvoicelines (partial records) and
 * https://learn.nexudus.com/rest-api/billing/get-coworkerinvoicelines-by-id.
 * @param {string} token
 * @param {Invoice} inv
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<Invoice>}
 */
export async function withLines(token, inv, fetchImpl) {
  const q = new URLSearchParams({ page: '1', size: String(MAX_LINES * 2), orderBy: 'Position', dir: '0', CoworkerInvoiceLine_CoworkerInvoice: inv.id });
  const res = await fetchJson(`${API}/billing/coworkerinvoicelines?${q}`, { headers: headers(token) }, BRAND, fetchImpl);
  /** @type {any[]} */ const records = (Array.isArray(res?.Records) ? res.Records : []).filter((/** @type {any} */ l) => minor(l?.SubTotal) !== 0);
  if (res?.HasNextPage || records.length > MAX_LINES) return { ...inv, problem: `More than ${MAX_LINES} lines` };
  const sign = inv.credit && records.reduce((s, l) => s + minor(l?.SubTotal), 0) > 0 ? -1 : 1;
  const netSum = sign * records.reduce((s, l) => s + minor(l?.SubTotal), 0);
  /** @type {Array<{ rec: any, ratePct: number, vatMinor: number }>} */
  let rated = [];
  // With no VAT, or VAT at exactly 25 % of positive lines (the highest Norwegian rate, so no mix can reach it), every
  // line has that rate and its rounded VAT equals what Nexudus stores; otherwise each line is read for TaxRate.
  const allPositive = records.every((l) => sign * minor(l?.SubTotal) > 0);
  const single = inv.vatMinor === 0 ? 0 : allPositive ? 25 : -1;
  if (single >= 0) {
    rated = records.map((rec) => ({ rec, ratePct: single, vatMinor: Math.round((sign * minor(rec?.SubTotal) * single) / 100) }));
    if (rated.reduce((s, r) => s + r.vatMinor, 0) !== inv.vatMinor || netSum !== inv.netMinor) rated = [];
  }
  if (rated.length === 0) {
    const full = await Promise.all(records.map((l) => fetchJson(`${API}/billing/coworkerinvoicelines/${encodeURIComponent(String(l?.Id))}`, { headers: headers(token) }, BRAND, fetchImpl)));
    rated = full.map((rec) => ({ rec, ratePct: Number(rec?.TaxRate ?? 0), vatMinor: sign * minor(rec?.TaxAmount) }));
  }
  /** @type {InvoiceLine[]} */ const lines = [];
  let problem = inv.problem;
  for (const { rec, ratePct, vatMinor } of rated) {
    const net = sign * minor(rec?.SubTotal);
    if (!STANDARD_RATES.includes(ratePct)) problem ||= `Tax rate ${ratePct} % is not a Norwegian rate`;
    const qty = sign * (Number(rec?.Quantity ?? 1) || 1);
    const unit = Math.round((net / qty)) / 100;
    const exact = Number.isInteger(qty * 100) && Math.round(unit * qty * 100) === net;
    const code = String(rec?.FinancialAccountCode ?? '').trim();
    lines.push({
      itemName: String(rec?.DisplayAs || rec?.Description || 'Invoice line').trim().slice(0, 255),
      quantity: exact ? qty : sign,
      unitPrice: exact ? unit : Math.abs(net) / 100,
      netMinor: net,
      vatMinor,
      ratePct,
      account: /^3[0-9]{3}$/.test(code) ? code : '',
    });
  }
  const lineNet = lines.reduce((s, l) => s + l.netMinor, 0);
  const lineVat = lines.reduce((s, l) => s + l.vatMinor, 0);
  if (!problem && lines.length === 0) problem = 'No invoice lines';
  if (!problem && (lineNet !== inv.netMinor || lineVat !== inv.vatMinor)) problem = 'Lines do not add up to the invoice total';
  return { ...inv, lines, problem };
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
 * Finds the ReAI customer by organization number, then email, then exact name, or creates it.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {InvoiceCustomer} c
 */
async function ensureCustomer(env, auth, c) {
  /** @param {Record<string, string>} query */
  const find = async (query) => /** @type {{ items: Array<{ id: number | null, name?: string | null }> }} */ (await reaiRequest(env, '/api/customers', { ...auth, query: { ...query, pageSize: '20' } })).items;
  const byOrg = c.orgnr ? (await find({ organizationNumber: c.orgnr }))[0] : undefined;
  if (byOrg?.id) return { id: byOrg.id, created: false };
  const byEmail = c.email ? (await find({ email: c.email }))[0] : undefined;
  if (byEmail?.id) return { id: byEmail.id, created: false };
  const byName = (await find({ name: c.name })).find((x) => String(x.name ?? '').trim().toLowerCase() === c.name.toLowerCase());
  if (byName?.id) return { id: byName.id, created: false };
  const countryCode = c.countryCode || 'NO';
  const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', {
    ...auth,
    method: 'POST',
    body: {
      name: c.name,
      privateContact: !c.orgnr,
      ...(c.orgnr && countryCode === 'NO' ? { organizationNumber: c.orgnr } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
      ...(c.zip ? { postalCode: c.zip } : {}),
      ...(c.city ? { city: c.city } : {}),
      countryCode,
    },
  }));
  return { id: created.id, created: true };
}

/** @param {{ invoices: Invoice[], token: string, zeroVat: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  /** @type {Map<string, number>} */ const totals = new Map();
  for (const i of ready) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.netMinor + i.vatMinor);
  return reaiCard({
    eyebrow: 'NEXUDUS → REAI INVOICES',
    title: `${state.invoices.length} issued in Nexudus`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: 'Invoices and credit notes' })}
        ${reaiMetric({ label: 'Total incl. VAT', value: [...totals].map(([c, m]) => `${formatMinor(m)} ${c}`).join(' · ') || '0,00' })}
        ${reaiMetric({ label: 'Left in Nexudus', value: String(state.invoices.length - ready.length), detail: 'See the reason per row' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th>Location</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i, n) => html`<tr id="${SLUG}-row-${n}">
          <td class="mono">${i.issueDate}</td><td class="mono">${i.credit ? 'CN ' : ''}${i.number}</td><td>${i.customerName}</td><td>${i.location}</td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currency}</td><td class="num">${formatMinor(i.vatMinor)}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${n}" hx-swap="outerHTML">
                  <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="token" value="${state.token}"><input type="hidden" name="zeroVat" value="${state.zeroVat}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice is imported with its Nexudus number and due date and booked by ReAI: customer receivable, sales per line and output VAT. Lines keep the financial account from Nexudus when it is a 3xxx account in ReAI, otherwise 3000, 3010, 3020 or 3100 by VAT rate. Credit notes are imported as negative invoices. Drafts and voided invoices are not listed.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample Nexudus invoices loaded. Connect to ReAI and fetch with an administrator login above.' }) : ''}
    `,
  });
}

/**
 * Imports one Nexudus invoice into ReAI (order + POST /api/invoices/import with snapshot lines, booked).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData} session
 * @param {string} token Nexudus bearer token
 * @param {string} invoiceId
 * @param {string} zeroVat
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function importInvoice(env, session, token, invoiceId, zeroVat, fetchImpl = fetch) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const head = mapInvoice(await fetchJson(`${API}/billing/coworkerinvoices/${encodeURIComponent(invoiceId)}`, { headers: headers(token) }, BRAND, fetchImpl));
  if (head.problem) throw new HttpError(400, `Nexudus ${head.number || invoiceId}: ${head.problem}.`);
  const externalReference = `nexudus-${head.id}`;
  const existing = /** @type {{ items: Array<{ id: number | null, customerId?: number | null, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { already: true, id: dup.invoiceId, number: String(dup.invoiceNumber ?? head.number), createdCustomer: false };
  const inv = await withLines(token, head, fetchImpl);
  if (inv.problem) throw new HttpError(400, `Nexudus ${inv.number}: ${inv.problem}.`);
  const [codes, accounts] = await Promise.all([
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } })),
    /** @type {Promise<Array<{ accountNumber: string }>>} */ (reaiRequest(env, '/api/chart-of-accounts/accounts', { ...auth, query: { accountNumberPrefix: '3', limit: '500' } })),
  ]);
  const valid = new Set(accounts.map((a) => a.accountNumber));
  const lines = inv.lines.map((l) => {
    const accountNumber = l.account && valid.has(l.account) ? l.account : DEFAULT_SALES[String(l.ratePct)] ?? '3000';
    if (!valid.has(accountNumber)) throw new HttpError(400, `Sales account ${accountNumber} does not exist in ReAI. Create it first.`);
    return { ...l, accountNumber, vatCode: lineVatCode(codes, l.ratePct, zeroVat) };
  });
  const dueDays = !inv.credit && inv.dueDate ? Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000)) : 0;
  let createdCustomer = false;
  /** @type {number} */ let orderId;
  /** @type {number} */ let customerId;
  if (dup?.id && dup.customerId) {
    orderId = dup.id;
    customerId = dup.customerId;
  } else {
    const customer = await ensureCustomer(env, auth, inv.customer);
    createdCustomer = customer.created;
    customerId = customer.id;
    orderId = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
      ...auth,
      method: 'POST',
      body: {
        customerId,
        currencyCode: inv.currency,
        daysUntilDue: dueDays,
        issueDate: inv.issueDate,
        orderDate: inv.issueDate,
        externalReference,
        sendEhf: false,
        comment: `Nexudus ${inv.credit ? 'credit note' : 'invoice'} ${inv.number}${inv.location ? ` · ${inv.location}` : ''}`.slice(0, 500),
        orderLines: lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode })),
      },
    })).id;
  }
  const imported = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: 'nexudus',
      sourceInstance: 'spaces.nexudus.com',
      externalId: inv.id,
      number: inv.number,
      customerId,
      issueDate: inv.issueDate,
      ...(inv.credit ? {} : { dueDate: inv.dueDate || inv.issueDate }),
      ...(inv.kid && inv.kid !== inv.number ? { paymentReference: inv.kid } : {}),
      accounting: 'book',
      automaticRemindersEnabled: false,
      orderId,
      snapshotLines: lines.map((l) => ({
        orderId,
        itemName: l.itemName,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        netAmount: l.netMinor / 100,
        taxAmount: l.vatMinor / 100,
        vatCode: l.vatCode,
        accountNumber: l.accountNumber,
      })),
    },
  }));
  return { already: false, id: imported.id, number: imported.number, createdCustomer };
}

/**
 * Handles /app/nexudus/* routes.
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
      <section class="app-intro"><p class="eyebrow">COWORKING & FLEX SPACE</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE NEXUDUS REST API',
          title: 'Fetch issued invoices',
          body: html`<p class="muted-note">Use the email and password of a Nexudus administrator with access to invoices (full administrator, or the CoworkerInvoice-List, CoworkerInvoice-Read and CoworkerInvoiceLine roles). Add the six digit code if the user has two factor authentication. The password is used once to get a token and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="nx-user">Administrator email</label><input id="nx-user" name="username" type="text" required autocomplete="off"></div>
                <div class="field"><label for="nx-pass">Password</label><input id="nx-pass" name="password" type="password" required autocomplete="off"></div>
                <div class="field"><label for="nx-totp">2FA code (if enabled)</label><input id="nx-totp" name="totp" inputmode="numeric" autocomplete="off"></div>
                <div class="field"><label for="nx-loc">Location ID (optional)</label><input id="nx-loc" name="location" inputmode="numeric" placeholder="All locations"></div>
                <div class="field"><label for="nx-from">Created from</label><input id="nx-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="nx-to">Created to</label><input id="nx-to" name="to" type="date" value="${today}" required></div>
                <div class="field"><label for="nx-zero">VAT code for 0 % lines</label><select id="nx-zero" name="zeroVat"><option value="outside">Outside the VAT Act, for example office rent (unntatt)</option><option value="exempt">Zero rated (fritatt)</option></select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from Nexudus</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, token: '', zeroVat: 'outside', isSample: true }));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const fields = {};
    for (const [k, v] of form.entries()) fields[k] = String(v);
    const zeroVat = fields.zeroVat === 'exempt' ? 'exempt' : 'outside';
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const { token, invoices } = await fetchApi(fields);
      if (invoices.length === 0) throw new HttpError(400, 'Nexudus has no issued invoices created in this period.');
      return htmlResponse(renderPreview({ invoices, token, zeroVat, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const invoiceId = (fields.invoiceId ?? '').trim();
      const token = (fields.token ?? '').trim();
      if (!/^[0-9]+$/.test(invoiceId) || !token) throw new HttpError(400, 'Fetch the invoices from Nexudus again.');
      const r = await importInvoice(env, session, token, invoiceId, zeroVat);
      const link = html`<a href="${reaiOrigin(env)}/invoice/${r.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Invoice ${r.number} ↗</a>`;
      return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: r.already ? 'Already in ReAI' : 'Imported and booked', tone: r.already ? 'warn' : 'success' })} ${link}${r.createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
