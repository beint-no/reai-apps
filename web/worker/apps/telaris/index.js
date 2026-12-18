// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {import('../../lib/api-http.js').FetchLike} FetchLike
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, discount: number, vatPercent: number, netMinor: number, vatMinor: number }} TelarisLine
 * @typedef {{ id: string, invoiceNo: string, type: 'invoice' | 'creditnote', customerId: string, customerNo: string, customer: string, orgNo: string, invoiceDate: string, dueDate: string, currency: string, netMinor: number, vatMinor: number, grossMinor: number, roundingMinor: number, kid: string, customerReference: string, ourReference: string, orderNo: string, project: string, status: string, exportStatus: string, lines: TelarisLine[], problem: string }} TelarisInvoice
 * @typedef {{ name: string, orgnr: string, email: string, address: string, address2: string, zip: string, city: string, countryCode: string, privateContact: boolean }} TelarisCustomer
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'telaris';
const BRAND = 'Telaris';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Telaris Invoices to ReAI';
const LEAD = 'Fetch invoices and credit notes from Telaris and import each one into ReAI with its Telaris number, lines, VAT and customer.';
const API = 'https://api.telaris.no/api/v3';
const PAGE_SIZE = 1000;
const MAX_PAGES = 3;

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');
/** @param {unknown} v */
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
/** @param {number} n */
const twoDecimals = (n) => Number.isFinite(n) && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

/**
 * Calls the Telaris API v3 with the private key.
 * Docs: https://api.telaris.no/api/docs/v3 (Bearer pk_prod_ key, envelope { result, message, error { code, message, hint } },
 * 429 with Retry-After).
 * @param {string} key
 * @param {string} path
 * @param {FetchLike} fetchImpl
 * @param {'json' | 'pdf'} [kind]
 * @returns {Promise<any>}
 */
async function telaris(key, path, fetchImpl, kind = 'json') {
  const res = await fetchImpl(`${API}${path}`, {
    headers: { authorization: `Bearer ${key}`, accept: kind === 'pdf' ? 'application/pdf' : 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status >= 300 && res.status < 400) throw new HttpError(400, `${BRAND} API redirected the request (HTTP ${res.status}).`);
  if (!res.ok) {
    /** @type {any} */ let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const code = str(body?.error?.code);
    const message = str(body?.error?.message) || str(body?.message);
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? '0');
      throw new HttpError(429, `${BRAND} API rate limit reached.${wait > 0 ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
    }
    if (code === 'AUTH_SCOPE') throw new HttpError(400, `${BRAND}: ${message || 'The API user lacks a scope'}. Ask your Telaris administrator to grant finance.invoice.read and customer.read.`);
    if (code === 'NOT_LICENSED') throw new HttpError(400, `${BRAND}: ${message || 'The module is not licensed for this instance'}.`);
    if (res.status === 401) throw new HttpError(400, `${BRAND} rejected the API key. Use the private key (pk_prod_…) from api.telaris.no.`);
    throw new HttpError(400, `${BRAND} API returned HTTP ${res.status}${message ? `: ${message}` : ''}.`);
  }
  return kind === 'pdf' ? res.arrayBuffer() : res.json();
}

/**
 * Maps a Telaris v3 Invoice to the import model and explains why it is left in Telaris, if so.
 * Credit notes are normalised to negative amounts, whatever sign Telaris sends.
 * @param {any} inv
 * @returns {TelarisInvoice}
 */
export function mapInvoice(inv) {
  const type = inv?.type === 'creditnote' ? 'creditnote' : 'invoice';
  const gross = minor(inv?.grossTotal);
  const sign = type === 'creditnote' && gross > 0 ? -1 : 1;
  /** @type {TelarisLine[]} */
  const lines = [];
  for (const row of /** @type {any[]} */ (Array.isArray(inv?.rows) ? inv.rows : [])) {
    const net = sign * minor(row?.netAmount);
    const vat = sign * minor(row?.vatAmount);
    if (net === 0 && vat === 0) continue;
    const qty = sign * Number(row?.quantity ?? 1);
    const unit = Number(row?.unitPrice ?? 0);
    const discount = Number(row?.discountPct ?? 0);
    const name = (str(row?.description) || str(row?.product?.sku) || 'Item').slice(0, 200);
    const exact =
      twoDecimals(qty) && twoDecimals(unit) && Number.isInteger(discount) && discount >= 0 && discount <= 100 && Math.round(qty * unit * (100 - discount)) === net;
    lines.push(
      exact
        ? { itemName: name, quantity: qty, unitPrice: unit, discount, vatPercent: Number(row?.vatPct ?? 0), netMinor: net, vatMinor: vat }
        : { itemName: `${name} (${Number(row?.quantity ?? 1)} × ${unit}${discount ? `, ${discount}% off` : ''})`.slice(0, 200), quantity: 1, unitPrice: net / 100, discount: 0, vatPercent: Number(row?.vatPct ?? 0), netMinor: net, vatMinor: vat },
    );
  }
  const netMinor = sign * minor(inv?.netTotal);
  const vatMinor = sign * minor(inv?.vatTotal);
  const roundingMinor = sign * minor(inv?.rounding);
  const currency = str(inv?.currency).toUpperCase();
  const exportStatus = str(inv?.exportStatus);
  const status = str(inv?.status);
  let problem = '';
  if (exportStatus === 'exported') problem = `Already exported to accounting${inv?.export?.voucherNo ? ` (voucher ${inv.export.voucherNo})` : ''}`;
  else if (status === 'writtenoff') problem = 'Written off in Telaris';
  else if (lines.length === 0) problem = 'No rows';
  else if (!/^[A-Z]{3}$/.test(currency)) problem = 'No currency';
  else if (!day(inv?.invoiceDate) || (type === 'invoice' && !day(inv?.dueDate))) problem = 'Missing invoice or due date';
  else if (Math.abs(lines.reduce((s, l) => s + l.netMinor, 0) - netMinor) > 1) problem = 'Rows do not add up to the net total';
  else if (Math.abs(lines.reduce((s, l) => s + l.vatMinor, 0) - vatMinor) > lines.length) problem = 'Row VAT does not add up to the VAT total';
  else if (netMinor + vatMinor + roundingMinor !== sign * gross) problem = 'Totals do not add up';
  else if (type === 'invoice' && netMinor + vatMinor <= 0) problem = 'Invoice total is not positive';
  return {
    id: str(inv?.id),
    invoiceNo: str(inv?.invoiceNo),
    type,
    customerId: str(inv?.customer?.id),
    customerNo: str(inv?.customer?.customerNo),
    customer: str(inv?.customer?.name),
    orgNo: str(inv?.customer?.orgNo),
    invoiceDate: day(inv?.invoiceDate),
    dueDate: day(inv?.dueDate),
    currency,
    netMinor,
    vatMinor,
    grossMinor: sign * gross,
    roundingMinor,
    kid: str(inv?.kid),
    customerReference: str(inv?.customerReference),
    ourReference: str(inv?.ourReference),
    orderNo: str(inv?.order?.orderNo),
    project: str(inv?.project?.name),
    status,
    exportStatus,
    lines,
    problem,
  };
}

/**
 * Lists invoices and credit notes dated in a range.
 * Docs: https://api.telaris.no/api/docs/v3 (GET /api/v3/finance/invoice/list: invoiceDateFrom, invoiceDateTo, exportStatus,
 * page, pageSize up to 1000, page.cursor for later pages; rows included).
 * @param {Record<string, string>} creds `apiKey`, `from`, `to`, `exportStatus` ('pending' or '')
 * @param {FetchLike} [fetchImpl]
 * @returns {Promise<TelarisInvoice[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const key = str(creds.apiKey);
  if (!/^pk_[a-z]+_/.test(key)) throw new HttpError(400, 'Enter the private Telaris key (pk_prod_…) from api.telaris.no.');
  const from = day(creds.from);
  const to = day(creds.to);
  if (!from || !to || from > to) throw new HttpError(400, 'Choose a valid date range.');
  const query = new URLSearchParams({ invoiceDateFrom: from, invoiceDateTo: to, pageSize: String(PAGE_SIZE), page: '1' });
  if (creds.exportStatus === 'pending') query.set('exportStatus', 'pending');
  /** @type {TelarisInvoice[]} */
  const out = [];
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new HttpError(400, `${BRAND} has more than ${MAX_PAGES * PAGE_SIZE} invoices in this range. Choose a shorter range.`);
    query.set('page', String(page));
    const data = await telaris(key, `/finance/invoice/list?${query}`, fetchImpl);
    for (const inv of /** @type {any[]} */ (Array.isArray(data?.invoices) ? data.invoices : [])) out.push(mapInvoice(inv));
    const cursor = str(data?.page?.cursor);
    if (!cursor) break;
    query.set('cursor', cursor);
  }
  return out.filter((i) => i.id).sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || Number(a.invoiceNo) - Number(b.invoiceNo));
}

/**
 * Reads the customer's address and email for creating it in ReAI.
 * Docs: GET /api/v3/customer/{id} (type company|consumer, name, firstname, lastname, orgNo, email, invoiceEmail,
 * mainAddress/invoiceAddress { line1, line2, zip, city, country ISO 3166-1 alpha-2 }).
 * @param {string} key
 * @param {string} id
 * @param {FetchLike} fetchImpl
 * @returns {Promise<TelarisCustomer>}
 */
async function fetchCustomer(key, id, fetchImpl) {
  const data = await telaris(key, `/customer/${encodeURIComponent(id)}`, fetchImpl);
  const c = data?.customer ?? {};
  const consumer = c.type === 'consumer';
  const address = c.invoiceAddress ?? c.mainAddress ?? {};
  return {
    name: (consumer ? `${str(c.firstname)} ${str(c.lastname)}`.trim() : str(c.name)) || str(c.name),
    orgnr: consumer ? '' : extractNorwegianOrg(str(c.orgNo)),
    email: str(c.invoiceEmail) || str(c.email),
    address: str(address.line1),
    address2: str(address.line2),
    zip: str(address.zip),
    city: str(address.city),
    countryCode: str(address.country).toUpperCase() || 'NO',
    privateContact: consumer,
  };
}

/** @param {VatCode[]} codes @param {number} ratePct */
function lineVatCode(codes, ratePct) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0 ? usable.find((c) => c.vatType === 'output_vat') : usable.find((c) => c.vatType === 'exempt') ?? usable.find((c) => c.vatType === 'outside_scope');
  if (!match) throw new HttpError(400, `ReAI has no invoice VAT code for ${ratePct}% in this company.`);
  return match.code;
}

/**
 * Finds the ReAI customer by organization number, then email, then exact name, or creates it from Telaris.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {TelarisInvoice} inv
 * @param {() => Promise<TelarisCustomer>} load
 */
async function ensureCustomer(env, auth, inv, load) {
  /** @param {Record<string, string>} query */
  const find = async (query) => /** @type {{ items: Array<{ id: number | null, name?: string | null }> }} */ (await reaiRequest(env, '/api/customers', { ...auth, query: { ...query, pageSize: '20' } })).items;
  const org = extractNorwegianOrg(inv.orgNo);
  const byOrg = org ? (await find({ organizationNumber: org }))[0] : undefined;
  if (byOrg?.id) return { id: byOrg.id, created: false };
  const c = await load();
  const byEmail = c.email ? (await find({ email: c.email }))[0] : undefined;
  if (byEmail?.id) return { id: byEmail.id, created: false };
  if (!c.orgnr && !c.email && c.name) {
    const byName = (await find({ name: c.name })).find((x) => str(x.name).toLowerCase() === c.name.toLowerCase());
    if (byName?.id) return { id: byName.id, created: false };
  }
  if (!c.name) throw new HttpError(400, `Telaris customer ${inv.customerNo} has no name. Create the customer in ReAI first.`);
  const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', {
    ...auth,
    method: 'POST',
    body: {
      name: c.name.slice(0, 200),
      privateContact: c.privateContact || !c.orgnr,
      ...(c.orgnr ? { organizationNumber: c.orgnr } : {}),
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

/** @param {ArrayBuffer} buf */
function base64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Imports one Telaris invoice or credit note: ReAI order with the lines, then POST /api/invoices/import (book) with the
 * Telaris number and original PDF.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {string} key
 * @param {string} id
 * @param {FetchLike} [fetchImpl]
 */
export async function importInvoice(env, auth, key, id, fetchImpl = fetch) {
  const externalReference = `telaris-invoice-${id}`;
  const [data, existing] = await Promise.all([
    telaris(key, `/finance/invoice/${encodeURIComponent(id)}`, fetchImpl),
    /** @type {Promise<{ items: Array<{ id: number | null, number: string, invoiceId?: number | null, invoiceNumber?: string | null }> }>} */ (
      reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } })
    ),
  ]);
  const inv = mapInvoice(data?.invoice);
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { status: 'duplicate', number: str(dup.invoiceNumber ?? dup.number), href: `${reaiOrigin(env)}/invoice/${dup.invoiceId}?tenantId=${auth.tenantId}`, createdCustomer: false };
  if (inv.problem) throw new HttpError(400, `Telaris ${inv.invoiceNo}: ${inv.problem}.`);
  const codes = /** @type {VatCode[]} */ (await reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } }));
  const isCredit = inv.type === 'creditnote';
  const dueDays = isCredit ? 0 : Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.invoiceDate)) / 86_400_000));
  let orderId = dup?.id ?? 0;
  let createdCustomer = false;
  if (!orderId) {
    const orderLines = inv.lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, ...(l.discount ? { discount: l.discount } : {}), vatCode: lineVatCode(codes, l.vatPercent) }));
    const customer = await ensureCustomer(env, auth, inv, () => fetchCustomer(key, inv.customerId, fetchImpl));
    createdCustomer = customer.created;
    const comment = [inv.orderNo ? `Telaris order ${inv.orderNo}` : '', inv.project, inv.ourReference].filter(Boolean).join(' · ');
    const order = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
      ...auth,
      method: 'POST',
      body: {
        customerId: customer.id,
        currencyCode: inv.currency,
        daysUntilDue: dueDays,
        issueDate: inv.invoiceDate,
        orderDate: inv.invoiceDate,
        externalReference,
        ...(inv.customerReference ? { buyerReference: inv.customerReference.slice(0, 200) } : {}),
        ...(comment ? { comment: comment.slice(0, 500) } : {}),
        orderLines,
      },
    }));
    orderId = order.id;
  }
  /** @type {ArrayBuffer} */
  let pdf = new ArrayBuffer(0);
  try {
    pdf = await telaris(key, `/finance/invoice/${encodeURIComponent(id)}/pdf`, fetchImpl, 'pdf');
  } catch {
    // The original PDF is optional; ReAI generates its own layout without it.
  }
  const invoice = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: SLUG,
      sourceInstance: 'telaris',
      externalId: id,
      number: inv.invoiceNo,
      issueDate: inv.invoiceDate,
      ...(isCredit ? {} : { dueDate: inv.dueDate }),
      accounting: 'book',
      orderId,
      ...(inv.kid && !isCredit ? { paymentReference: inv.kid } : {}),
      ...(inv.roundingMinor !== 0 ? { payableRoundingAmount: inv.roundingMinor / 100 } : {}),
      ...(pdf.byteLength > 0 && pdf.byteLength <= 10 * 1024 * 1024 ? { originalPdf: { filename: `telaris-${inv.invoiceNo}.pdf`, contentBase64: base64(pdf) } } : {}),
    },
  }));
  return { status: 'imported', number: invoice.number, href: invoice.webUrl ?? `${reaiOrigin(env)}/invoice/${invoice.id}?tenantId=${auth.tenantId}`, createdCustomer };
}

/** @returns {TelarisInvoice[]} */
function sampleInvoices() {
  return [
    mapInvoice({
      id: 'oid:inv-sample-1', invoiceNo: 20451, type: 'invoice', status: 'open', exportStatus: 'pending',
      customer: { id: 'oid:cus-1', customerNo: 1042, name: 'Fjordbåt Service AS', orgNo: '923609016' },
      order: { id: 'oid:ord-1', orderNo: 7810 }, invoiceDate: '2026-11-03', dueDate: '2026-11-17', currency: 'NOK',
      netTotal: 12450, vatTotal: 3112.5, grossTotal: 15562.5, rounding: 0, kid: '0204510000012',
      rows: [
        { lineNo: 1, description: 'Service, påhengsmotor', quantity: 6, unitPrice: 1150, discountPct: 0, netAmount: 6900, vatPct: 25, vatAmount: 1725 },
        { lineNo: 2, description: 'Impeller', quantity: 2, unitPrice: 3083.33, discountPct: 10, netAmount: 5550, vatPct: 25, vatAmount: 1387.5 },
      ],
    }),
    mapInvoice({
      id: 'oid:inv-sample-2', invoiceNo: 20452, type: 'creditnote', status: 'open', exportStatus: 'pending',
      customer: { id: 'oid:cus-1', customerNo: 1042, name: 'Fjordbåt Service AS', orgNo: '923609016' },
      invoiceDate: '2026-11-05', dueDate: '2026-11-05', currency: 'NOK', netTotal: -1150, vatTotal: -287.5, grossTotal: -1437.5, rounding: 0,
      rows: [{ lineNo: 1, description: 'Kreditering arbeid', quantity: -1, unitPrice: 1150, discountPct: 0, netAmount: -1150, vatPct: 25, vatAmount: -287.5 }],
    }),
    mapInvoice({
      id: 'oid:inv-sample-3', invoiceNo: 20398, type: 'invoice', status: 'paid', exportStatus: 'exported', export: { voucherNo: '1288' },
      customer: { id: 'oid:cus-2', customerNo: 1007, name: 'Kari Nordmann', orgNo: null }, invoiceDate: '2026-11-01', dueDate: '2026-11-15', currency: 'NOK',
      netTotal: 800, vatTotal: 200, grossTotal: 1000, rounding: 0, rows: [{ lineNo: 1, description: 'Vinterlagring', quantity: 1, unitPrice: 800, discountPct: 0, netAmount: 800, vatPct: 25, vatAmount: 200 }],
    }),
  ];
}

/** @param {{ invoices: TelarisInvoice[], apiKey: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  const sum = (/** @type {TelarisInvoice[]} */ list, /** @type {(i: TelarisInvoice) => number} */ f) => list.reduce((s, i) => s + f(i), 0);
  const currencies = [...new Set(ready.map((i) => i.currency))].join(', ') || 'NOK';
  return reaiCard({
    eyebrow: 'TELARIS FINANCE → REAI',
    title: `${state.invoices.length} invoices and credit notes`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: 'Invoices and credit notes' })}
        ${reaiMetric({ label: 'Net total', value: `${formatMinor(sum(ready, (i) => i.netMinor))} ${currencies}`, detail: 'Excluding VAT, credit notes deducted' })}
        ${reaiMetric({ label: 'Left in Telaris', value: String(state.invoices.length - ready.length), detail: 'Exported, written off or not adding up' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th class="num">Total</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i, n) => html`<tr id="${SLUG}-row-${n}">
          <td class="mono">${i.invoiceDate}</td>
          <td class="mono">${i.type === 'creditnote' ? `Credit note ${i.invoiceNo}` : i.invoiceNo}</td>
          <td>${i.customer}<div class="muted-note">${i.customerNo ? `Customer ${i.customerNo}` : ''}${i.orderNo ? ` · order ${i.orderNo}` : ''}</div></td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currency}</td><td class="num">${formatMinor(i.vatMinor)}</td><td class="num">${formatMinor(i.grossMinor)}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${n}" hx-swap="outerHTML">
                  <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="apiKey" value="${state.apiKey}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice becomes a ReAI order with one line per Telaris row and is imported with the Telaris number, KID, original PDF and VAT, then booked by ReAI. Payments are not imported; match them in ReAI bank reconciliation. Invoices already exported to an accounting system from Telaris are left out to avoid double booking.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample Telaris invoices loaded. Connect to ReAI and fetch with your Telaris key above.' }) : ''}
    `,
  });
}

/**
 * Handles /app/telaris/* routes.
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
      <section class="app-intro"><p class="eyebrow">TRADES & SERVICE ERP</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'TELARIS API V3',
          title: 'Fetch Telaris invoices',
          body: html`<p class="muted-note">A Telaris administrator creates an API user under Admin, Users with the scopes finance.invoice.read and customer.read and gives you its public key (sk_prod_…). Log in at api.telaris.no, choose Add new API connection, paste the public key and copy the private key (pk_prod_…). The key is used only for these requests and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="tl-key">Private key</label><input id="tl-key" name="apiKey" type="password" autocomplete="off" required placeholder="pk_prod_…"></div>
                <div class="field"><label for="tl-from">Invoice date from</label><input id="tl-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="tl-to">Invoice date to</label><input id="tl-to" name="to" type="date" value="${today}" required></div>
                <div class="field"><label for="tl-export">Show</label><select id="tl-export" name="exportStatus"><option value="pending">Not exported to accounting yet</option><option value="">All invoices</option></select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from Telaris</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: sampleInvoices(), apiKey: '', isSample: true }));
  try {
    const form = await request.formData();
    const apiKey = str(form.get('apiKey'));
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const invoices = await fetchApi({ apiKey, from: str(form.get('from')), to: str(form.get('to')), exportStatus: str(form.get('exportStatus')) });
      if (invoices.length === 0) throw new HttpError(400, 'Telaris has no invoices in this range.');
      return htmlResponse(renderPreview({ invoices, apiKey, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const id = str(form.get('invoiceId'));
      if (!id || id.length > 200 || !apiKey) throw new HttpError(400, 'Fetch the invoices from Telaris again.');
      const r = await importInvoice(env, { token: session.accessToken, tenantId: session.tenantId }, apiKey, id);
      return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: r.status === 'duplicate' ? `Already in ReAI as invoice ${r.number}` : `Imported as ${r.number}`, tone: r.status === 'duplicate' ? 'warn' : 'success' })} <a href="${r.href}" target="_blank" rel="noopener">Open in ReAI ↗</a>${r.createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
