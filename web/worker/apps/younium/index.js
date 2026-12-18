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
 * @typedef {{ id: string, number: string, credit: boolean, issueDate: string, dueDate: string, currency: string, customerName: string, accountId: string, netMinor: number, vatMinor: number, roundingMinor: number, kid: string, lines: InvoiceLine[], problem: string }} Invoice
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 * @typedef {{ token: string, region: string, legalEntity: string }} Conn
 */

const SLUG = 'younium';
const BRAND = 'Younium';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Younium Invoices to ReAI';
const LEAD = 'Fetch posted Younium invoices and credit notes for a period and import each one into ReAI with its original number, lines, VAT and PDF, booked to the customer ledger.';
const HOSTS = /** @type {Record<string, string>} */ ({ eu: 'https://api.younium.com', us: 'https://api.us.younium.com' });
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const COUNTRIES = /** @type {Record<string, string>} */ ({ norway: 'NO', norge: 'NO', noreg: 'NO', sweden: 'SE', sverige: 'SE', denmark: 'DK', danmark: 'DK', finland: 'FI', suomi: 'FI', iceland: 'IS', germany: 'DE', 'united kingdom': 'GB', 'united states': 'US', netherlands: 'NL' });
const DEFAULT_SALES = /** @type {Record<string, string>} */ ({ 25: '3000', 15: '3010', 12: '3020', 0: '3100' });

/** @type {Invoice[]} */
const SAMPLE = [
  {
    id: 'c3e1b8a2-0d55-4b1e-9f3a-2f1f0a6a1001', number: '10421', credit: false, issueDate: '2026-11-01', dueDate: '2026-11-15', currency: 'NOK', customerName: 'Fjord Analyse AS', accountId: 'a1', netMinor: 1200000, vatMinor: 300000, roundingMinor: 0, kid: '1042106',
    lines: [{ itemName: 'Platform licence, November', quantity: 1, unitPrice: 12000, netMinor: 1200000, vatMinor: 300000, ratePct: 25, account: '3000' }], problem: '',
  },
  {
    id: 'c3e1b8a2-0d55-4b1e-9f3a-2f1f0a6a1002', number: '10422', credit: true, issueDate: '2026-11-03', dueDate: '', currency: 'NOK', customerName: 'Nordlys Media AS', accountId: 'a2', netMinor: -150000, vatMinor: -37500, roundingMinor: 0, kid: '',
    lines: [{ itemName: 'Credit: seats removed', quantity: -1, unitPrice: 1500, netMinor: -150000, vatMinor: -37500, ratePct: 25, account: '3000' }], problem: '',
  },
];

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');

/** @param {string} region */
function host(region) {
  const h = HOSTS[region];
  if (!h) throw new HttpError(400, 'Choose the Younium region.');
  return h;
}

/** @param {Conn} c */
function headers(c) {
  return {
    authorization: `Bearer ${c.token}`,
    accept: 'application/json',
    'api-version': '2.1',
    ...(c.legalEntity ? { 'legal-entity': c.legalEntity } : {}),
  };
}

/**
 * Exchanges a Younium personal token (client ID and secret) for a JWT.
 * Docs: https://developer.younium.com/get-started (POST /auth/v2/token, JWT valid 24 hours).
 * @param {string} region
 * @param {string} clientId
 * @param {string} secret
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function login(region, clientId, secret, fetchImpl) {
  const res = await fetchJson(`${host(region)}/auth/v2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ clientId, secret }),
  }, BRAND, fetchImpl);
  const token = typeof res?.access_token === 'string' ? res.access_token : '';
  if (!token) throw new HttpError(400, 'Younium did not return an access token. Check the client ID and secret.');
  return token;
}

/**
 * Younium answers HTTP 400 when a search matches nothing (developer resources, "No records found").
 * @param {string} url
 * @param {Conn} c
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<any>}
 */
async function getOrEmpty(url, c, fetchImpl) {
  const res = await fetchImpl(url, { headers: headers(c), redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (res.status === 400) return null;
  if (res.status === 403) throw new HttpError(400, 'Younium refused access. Check the legal entity and that your user may read invoices.');
  if (res.status === 429) throw new HttpError(429, 'Younium API rate limit reached. Try again in a minute.');
  if (!res.ok) throw new HttpError(400, `Younium API returned HTTP ${res.status}. Verify your credentials and permissions.`);
  return res.json();
}

/**
 * Maps one Younium API 2.1 InvoiceResponse to an import candidate.
 * @param {any} inv
 * @returns {Invoice}
 */
export function mapInvoice(inv) {
  const type = String(inv?.invoiceType ?? 'Invoice');
  const credit = type === 'Credit';
  const totalRaw = minor(inv?.totalAmount);
  const sign = credit && totalRaw > 0 ? -1 : 1;
  /** @type {InvoiceLine[]} */ const lines = [];
  let problem = '';
  for (const l of /** @type {any[]} */ (Array.isArray(inv?.invoiceLines) ? inv.invoiceLines : [])) {
    const net = sign * minor(l?.subtotal);
    const vat = sign * minor(l?.tax);
    if (net === 0 && vat === 0) continue;
    const rawRate = Number(l?.taxRate ?? 0);
    const ratePct = Math.round((rawRate > 0 && rawRate < 1 ? rawRate * 100 : rawRate) * 100) / 100;
    if (Math.abs(Math.round((net * ratePct) / 100) - vat) > 1) problem ||= `VAT on "${String(l?.productName ?? l?.chargeDescription ?? 'line')}" does not match ${ratePct} %`;
    const qtyRaw = Number(l?.quantity ?? 1) || 1;
    const qty = sign * qtyRaw;
    const unit = Math.round(Number(l?.price ?? 0) * 100) / 100;
    const exact = Number.isInteger(qty * 100) && Math.round(unit * qty * 100) === net;
    const name = [l?.productName, l?.chargeDescription].filter((x) => typeof x === 'string' && x.trim()).map((x) => String(x).trim()).join(': ') || 'Invoice line';
    const period = day(l?.servicePeriodStartDate) && day(l?.servicePeriodEndDate) ? ` (${day(l.servicePeriodStartDate)} to ${day(l.servicePeriodEndDate)})` : '';
    const code = String(l?.recognizedRevenue?.code ?? '').trim();
    lines.push({
      itemName: `${name}${period}`.slice(0, 255),
      quantity: exact ? qty : sign,
      unitPrice: exact ? unit : Math.abs(net) / 100,
      netMinor: net,
      vatMinor: vat,
      ratePct,
      account: /^3[0-9]{3}$/.test(code) ? code : '',
    });
  }
  const netMinor = lines.reduce((s, l) => s + l.netMinor, 0);
  const vatMinor = lines.reduce((s, l) => s + l.vatMinor, 0);
  const roundingMinor = sign * minor(inv?.totalRoundingAmount);
  const status = String(inv?.status ?? '');
  if (status !== 'Posted' && status !== 'Settled') problem = `Status ${status || 'unknown'}`;
  else if (type === 'OnAccount' || type === 'OnAccountCredit') problem = 'On-account invoice';
  else if (!inv?.invoiceNumber) problem = 'No invoice number';
  else if (lines.length === 0) problem ||= 'No invoice lines';
  else if (Math.abs(netMinor + vatMinor + roundingMinor - sign * totalRaw) > 1) problem ||= 'Lines do not add up to the invoice total';
  else if (!/^[A-Z]{3}$/.test(String(inv?.currency ?? '').toUpperCase())) problem ||= 'Invoice has no currency';
  const ocr = String(inv?.ocrNumber ?? '').trim();
  return {
    id: String(inv?.id ?? ''),
    number: String(inv?.invoiceNumber ?? '').trim(),
    credit: credit || netMinor + vatMinor < 0,
    issueDate: day(inv?.invoiceDate),
    dueDate: day(inv?.dueDate),
    currency: String(inv?.currency ?? '').toUpperCase(),
    customerName: String(inv?.account?.name ?? '').trim(),
    accountId: String(inv?.account?.id ?? ''),
    netMinor,
    vatMinor,
    roundingMinor,
    kid: /^[0-9]{2,25}$/.test(ocr) ? ocr : '',
    lines,
    problem,
  };
}

/**
 * Lists posted and settled Younium invoices with lines for a period.
 * Docs: https://developer.younium.com/api-s/api-2.1/invoices (GET /Invoices with filter, PageSize, PageNumber;
 * response InvoiceResponseListPagedResponse with totalPages) and
 * https://developer.younium.com/documentation/developer-resources/developer-resources (filter syntax, 100 records per page).
 * @param {Record<string, string>} creds `clientId`, `secret`, `region`, `legalEntity`, `from`, `to`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ conn: Conn, invoices: Invoice[] }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const clientId = (creds.clientId ?? '').trim();
  const secret = (creds.secret ?? '').trim();
  const region = (creds.region ?? 'eu').trim();
  const from = isoDate(creds.from);
  const to = isoDate(creds.to);
  if (!clientId || !secret) throw new HttpError(400, 'Enter the client ID and secret key of your Younium personal token.');
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  const token = await login(region, clientId, secret, fetchImpl);
  /** @type {Conn} */ const conn = { token, region, legalEntity: (creds.legalEntity ?? '').trim().slice(0, 100) };
  const filter = `invoiceDate ge datetime'${from}' and invoiceDate le datetime'${to}' and (status eq 'Posted' or status eq 'Settled')`;
  /** @type {Invoice[]} */ const invoices = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const q = new URLSearchParams({ filter, orderBy: 'invoiceDate asc', pageSize: String(PAGE_SIZE), pageNumber: String(page) });
    const res = await getOrEmpty(`${host(region)}/Invoices?${q}`, conn, fetchImpl);
    /** @type {any[]} */ const data = Array.isArray(res?.data) ? res.data : [];
    invoices.push(...data.map(mapInvoice));
    const totalPages = Number(res?.totalPages ?? 0);
    if (!res || data.length < PAGE_SIZE || page >= totalPages) return { conn, invoices };
  }
  throw new HttpError(400, `Younium has more than ${MAX_PAGES * PAGE_SIZE} invoices in this period. Choose a shorter period.`);
}

/**
 * Reads the billed account for the ReAI customer. Docs: API 2.1 GET /Accounts/{id} (AccountResponse).
 * @param {Conn} c
 * @param {string} accountId
 * @param {string} fallbackName
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<InvoiceCustomer>}
 */
async function fetchCustomer(c, accountId, fallbackName, fetchImpl) {
  const a = accountId ? await getOrEmpty(`${host(c.region)}/Accounts/${encodeURIComponent(accountId)}`, c, fetchImpl) : null;
  const addr = a?.defaultInvoiceAddress ?? {};
  const country = String(addr?.country ?? '').trim();
  const countryCode = /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : COUNTRIES[country.toLowerCase()] ?? (country ? '' : 'NO');
  return {
    name: String(a?.name ?? fallbackName).trim().slice(0, 75),
    orgnr: extractNorwegianOrg(String(a?.organizationNumber ?? a?.taxRegistrationNumber ?? '')),
    email: String(a?.invoiceEmailAddress ?? '').trim(),
    address: String(addr?.street ?? '').trim(),
    address2: String(addr?.street2 ?? '').trim(),
    zip: String(addr?.zip ?? '').trim(),
    city: String(addr?.city ?? '').trim(),
    countryCode,
  };
}

/**
 * Downloads the PDF generated when the invoice was posted, as base64 (empty when unavailable or over 10 MiB).
 * Docs: API 2.1 GET /Invoices/invoiceDownloadAttachment/{invoiceId}.
 * @param {Conn} c
 * @param {string} id
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function fetchPdf(c, id, fetchImpl) {
  const res = await fetchImpl(`${host(c.region)}/Invoices/invoiceDownloadAttachment/${encodeURIComponent(id)}`, { headers: { ...headers(c), accept: 'application/pdf' }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return '';
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024 || String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return '';
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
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
  if (!/^[A-Z]{2}$/.test(c.countryCode)) throw new HttpError(400, `Create the customer "${c.name}" in ReAI first (country not recognised).`);
  const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', {
    ...auth,
    method: 'POST',
    body: {
      name: c.name,
      privateContact: false,
      ...(c.orgnr && c.countryCode === 'NO' ? { organizationNumber: c.orgnr } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
      ...(c.address2 ? { addressPart2: c.address2 } : {}),
      ...(c.zip ? { postalCode: c.zip } : {}),
      ...(c.city ? { city: c.city } : {}),
      countryCode: c.countryCode,
    },
  }));
  return { id: created.id, created: true };
}

/** @param {{ invoices: Invoice[], conn: Conn | null, zeroVat: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  const totals = new Map();
  for (const i of ready) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.netMinor + i.vatMinor + i.roundingMinor);
  return reaiCard({
    eyebrow: 'YOUNIUM → REAI INVOICES',
    title: `${state.invoices.length} posted in Younium`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: 'Invoices and credit notes' })}
        ${reaiMetric({ label: 'Total incl. VAT', value: [...totals].map(([c, m]) => `${formatMinor(m)} ${c}`).join(' · ') || '0,00' })}
        ${reaiMetric({ label: 'Left in Younium', value: String(state.invoices.length - ready.length), detail: 'See the reason per row' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i, n) => html`<tr id="${SLUG}-row-${n}">
          <td class="mono">${i.issueDate}</td><td class="mono">${i.credit ? 'CN ' : ''}${i.number}</td><td>${i.customerName}</td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currency}</td><td class="num">${formatMinor(i.vatMinor)}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample || !state.conn
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${n}" hx-swap="outerHTML">
                  <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="token" value="${state.conn.token}">
                  <input type="hidden" name="region" value="${state.conn.region}"><input type="hidden" name="legalEntity" value="${state.conn.legalEntity}">
                  <input type="hidden" name="zeroVat" value="${state.zeroVat}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice is imported with its Younium number, due date, KID and PDF, and booked by ReAI: customer receivable, sales per line on the revenue account from Younium (or 3000, 3010, 3020 or 3100 by VAT rate) and output VAT. Credit notes are imported as negative invoices. Drafts and cancelled invoices are not listed.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample Younium invoices loaded. Connect to ReAI and fetch with your personal token above.' }) : ''}
    `,
  });
}

/**
 * Imports one Younium invoice into ReAI (order + POST /api/invoices/import with snapshot lines, booked).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData} session
 * @param {Conn} conn
 * @param {string} invoiceId
 * @param {string} zeroVat
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function importInvoice(env, session, conn, invoiceId, zeroVat, fetchImpl = fetch) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const raw = await getOrEmpty(`${host(conn.region)}/Invoices/${encodeURIComponent(invoiceId)}`, conn, fetchImpl);
  if (!raw) throw new HttpError(400, 'Younium did not return this invoice. Fetch the list again.');
  const inv = mapInvoice(raw);
  if (inv.problem) throw new HttpError(400, `Younium ${inv.number}: ${inv.problem}.`);
  const externalReference = `younium-${inv.id}`.slice(0, 100);
  const existing = /** @type {{ items: Array<{ id: number | null, number: string, customerId?: number | null, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { already: true, id: dup.invoiceId, number: String(dup.invoiceNumber ?? inv.number), createdCustomer: false, pdf: false };
  const [codes, accounts] = await Promise.all([
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } })),
    /** @type {Promise<Array<{ accountNumber: string }>>} */ (reaiRequest(env, '/api/chart-of-accounts/accounts', { ...auth, query: { accountNumberPrefix: '3', limit: '500' } })),
  ]);
  const valid = new Set(accounts.map((a) => a.accountNumber));
  const lines = inv.lines.map((l) => {
    const fallback = DEFAULT_SALES[String(l.ratePct)] ?? '3000';
    const accountNumber = l.account && valid.has(l.account) ? l.account : fallback;
    if (!valid.has(accountNumber)) throw new HttpError(400, `Sales account ${accountNumber} does not exist in ReAI. Create it or map the product in Younium.`);
    return { ...l, accountNumber, vatCode: lineVatCode(codes, l.ratePct, zeroVat) };
  });
  const dueDays = !inv.credit && inv.dueDate ? Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000)) : 0;
  let createdCustomer = false;
  /** @type {{ id: number }} */
  let order;
  /** @type {number} */
  let customerId;
  if (dup?.id && dup.customerId) {
    order = { id: dup.id };
    customerId = dup.customerId;
  } else {
    const customerData = await fetchCustomer(conn, inv.accountId, inv.customerName, fetchImpl);
    const customer = await ensureCustomer(env, auth, customerData);
    createdCustomer = customer.created;
    customerId = customer.id;
    order = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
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
        comment: `Younium ${inv.credit ? 'credit note' : 'invoice'} ${inv.number}`,
        orderLines: lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode })),
      },
    }));
  }
  const pdf = await fetchPdf(conn, inv.id, fetchImpl);
  const imported = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: 'younium',
      sourceInstance: `${conn.region}:${conn.legalEntity || 'default'}`,
      externalId: inv.id,
      number: inv.number,
      customerId,
      issueDate: inv.issueDate,
      ...(inv.credit ? {} : { dueDate: inv.dueDate || inv.issueDate }),
      ...(inv.kid && inv.kid !== inv.number ? { paymentReference: inv.kid } : {}),
      ...(inv.roundingMinor ? { payableRoundingAmount: inv.roundingMinor / 100 } : {}),
      accounting: 'book',
      automaticRemindersEnabled: false,
      orderId: order.id,
      snapshotLines: lines.map((l) => ({
        orderId: order.id,
        itemName: l.itemName,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        netAmount: l.netMinor / 100,
        taxAmount: l.vatMinor / 100,
        vatCode: l.vatCode,
        accountNumber: l.accountNumber,
      })),
      ...(pdf ? { originalPdf: { filename: `younium-${inv.number}.pdf`.replace(/[^A-Za-z0-9._-]/g, '_'), contentBase64: pdf } } : {}),
    },
  }));
  return { already: false, id: imported.id, number: imported.number, createdCustomer, pdf: Boolean(pdf) };
}

/**
 * Handles /app/younium/* routes.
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
      <section class="app-intro"><p class="eyebrow">SUBSCRIPTION BILLING</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE YOUNIUM API 2.1',
          title: 'Fetch posted invoices',
          body: html`<p class="muted-note">In Younium, open your user menu → Privacy &amp; Security → Personal Tokens → Generate Token, and copy the client ID and secret key. The user needs permission to read invoices and accounts. Credentials are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="yo-id">Client ID</label><input id="yo-id" name="clientId" required autocomplete="off"></div>
                <div class="field"><label for="yo-secret">Secret key</label><input id="yo-secret" name="secret" type="password" required autocomplete="off"></div>
                <div class="field"><label for="yo-region">Region</label><select id="yo-region" name="region"><option value="eu">Europe (api.younium.com)</option><option value="us">US (api.us.younium.com)</option></select></div>
                <div class="field"><label for="yo-le">Legal entity (if you have several)</label><input id="yo-le" name="legalEntity" placeholder="Name or ID"></div>
                <div class="field"><label for="yo-from">Invoice date from</label><input id="yo-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="yo-to">Invoice date to</label><input id="yo-to" name="to" type="date" value="${today}" required></div>
                <div class="field"><label for="yo-zero">VAT code for 0 % lines</label><select id="yo-zero" name="zeroVat"><option value="exempt">Zero rated, for example export (fritatt)</option><option value="outside">Outside the VAT Act (unntatt)</option></select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from Younium</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, conn: null, zeroVat: 'exempt', isSample: true }));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const fields = {};
    for (const [k, v] of form.entries()) fields[k] = String(v);
    const zeroVat = fields.zeroVat === 'outside' ? 'outside' : 'exempt';
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const { conn, invoices } = await fetchApi(fields);
      if (invoices.length === 0) throw new HttpError(400, 'Younium has no posted invoices in this period.');
      return htmlResponse(renderPreview({ invoices, conn, zeroVat, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const invoiceId = (fields.invoiceId ?? '').trim();
      const token = (fields.token ?? '').trim();
      if (!/^[0-9a-fA-F-]{8,64}$/.test(invoiceId) || !token) throw new HttpError(400, 'Fetch the invoices from Younium again.');
      const r = await importInvoice(env, session, { token, region: fields.region ?? 'eu', legalEntity: (fields.legalEntity ?? '').trim() }, invoiceId, zeroVat);
      const link = html`<a href="${reaiOrigin(env)}/invoice/${r.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Invoice ${r.number} ↗</a>`;
      return htmlResponse(html`<tr><td colspan="6">${reaiBadge({ text: r.already ? 'Already in ReAI' : 'Imported and booked', tone: r.already ? 'warn' : 'success' })} ${link}${r.createdCustomer ? ' · new customer' : ''}${r.already || r.pdf ? '' : ' · no PDF from Younium'}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
