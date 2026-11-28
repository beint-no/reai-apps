// @ts-check
import { assertPublicHttpsUrl, fetchJson, isoDate, num, renderApiFetchCard } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/** @typedef {{ ref: string, date: string, customerName: string, description: string, hours: number, amountExVat: number, project: string }} TradeRow */
/** @typedef {{ id: number, name: string }} SimpleRef */
/** @typedef {{ hmId: number, name: string, orgnr: string, email: string }} HmCustomer */
/**
 * Amounts are signed NOK øre; credit notes are negative.
 * @typedef {{ id: number, number: string, kind: 'invoice' | 'creditNote', issueDate: string, dueDate: string, description: string, kid: string, ratePct: number, netMinor: number, vatMinor: number, roundMinor: number, customer: HmCustomer, problem: string | null, vatCode: string, accountNumber: string }} HmInvoice
 */
/** @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} ReaiVatCode */
/** @typedef {{ id: number, name: string | null, email?: string | null, invoiceEmail?: string | null, organizationNumber?: string | null }} ReaiCustomer */

const BRAND = 'Handyman';
const TITLE = 'Handyman Field Service Sync';
const LEAD = 'Import issued Handyman invoices and credit notes as booked ReAI invoices, or stage completed service orders as ReAI orders and timesheets.';
const MAX_ORDERS = 12;
const MAX_ORDER_PAGES = 5;
const CONCURRENCY = 4;
const MAX_INVOICES = 40;
const MAX_INVOICE_PAGES = 2;
const MAX_INVOICE_CUSTOMERS = 20;
/** Preferred ReAI output VAT codes for Norwegian rates. */
const STANDARD_OUTPUT_CODES = /** @type {Record<number, string>} */ ({ 25: '3', 15: '31', 12: '33' });

/** @type {TradeRow[]} */
const SAMPLE_ROWS = [
  { ref: 'HM-7712', date: '2026-10-13', customerName: 'Senter Drift AS', description: 'Filterbytte og balansering aggregat 2', hours: 5.5, amountExVat: 7850, project: 'ServiceOrder' },
  { ref: 'HM-7719', date: '2026-10-19', customerName: 'Bergen Hotelldrift AS', description: 'Utbedring lekkasje teknisk rom', hours: 4, amountExVat: 6400, project: 'RepairOrder' },
];

/** @type {Record<number, string>} */
const ORDER_TYPES = { 0: 'WorkOrder', 10: 'InstallationOrder', 11: 'RepairOrder', 12: 'ServiceOrder', 13: 'InvoiceOrder' };

/**
 * Validates the Handyman connection fields and returns a GET helper for one action.
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
function handymanClient(creds, fetchImpl) {
  const apiKey = (creds.apiKey ?? '').trim();
  const clientId = (creds.clientId ?? '').trim();
  const from = isoDate(creds.fromDate);
  const to = isoDate(creds.toDate);
  if (!apiKey || !clientId) throw new HttpError(400, 'Enter the Handyman API key and client number.');
  if (!(creds.baseUrl ?? '').trim()) throw new HttpError(400, 'Enter the https address of your Handyman API server.');
  if (to < from) throw new HttpError(400, 'The to date must be on or after the from date.');
  const base = assertPublicHttpsUrl(creds.baseUrl ?? '').origin;
  const headers = { apikey: apiKey, handymanclientid: clientId, accept: 'application/json' };
  /** @param {string} path */
  const get = (path) => fetchJson(`${base}${path}`, { headers }, BRAND, fetchImpl);
  return { get, from, to, clientId };
}

/**
 * Fetches completed service orders from a Handyman API server.
 * Docs: https://support.gsgroup.no/hc/en-us/articles/9651307325713 (Swagger: https://hmapi.gsgroup.io:19000/swagger/ui/index,
 * spec /swagger/docs/v1; API key in the `apiKey` header and the `HandymanClientId` header),
 * https://support.gsgroup.no/hc/en-us/articles/17674524711441 and /17762953047953 (API key and https setup in
 * Handyman ControlCenter on the customer's server), https://support.gsgroup.no/hc/en-us/articles/11054099455633
 * (GET /api/orders with Status=2 for completed, LastChanged, PageSize and StartIndex).
 * Per order: GET /api/orders/{orderId}/salarycoderegistrations (Amount, Unit 0 = hours, CustomerPrice) and,
 * unless the order has a fixed price, GET /api/orders/{orderId}/materials (Quantity, CustomerPrice); per unique
 * invoice customer GET /api/customers/{id} (CustomerName). At most 5 + 12 * 3 = 41 subrequests, 4 at a time.
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<TradeRow[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const { get, from, to } = handymanClient(creds, fetchImpl);

  // Completed orders changed since the period start. The API has no finish date filter, so the
  // finish date is checked locally.
  /** @type {any[]} */ const orders = [];
  for (let page = 0; ; page++) {
    if (page === MAX_ORDER_PAGES) throw new HttpError(400, `Handyman has more than ${MAX_ORDER_PAGES * 100} completed orders changed since ${from}. Choose a shorter period.`);
    const query = new URLSearchParams({ status: '2', lastChanged: `${from}T00:00:00`, pageSize: '100', startIndex: String(page * 100), dateTimeBehaviour: '0' });
    const batch = await get(`/api/orders?${query}`);
    const items = Array.isArray(batch) ? batch : [];
    orders.push(...items);
    if (items.length < 100) break;
  }
  /** @param {any} o */
  const finished = (o) => isoDate(o.OrderHead?.ActualFinishDate ?? o.OrderHead?.FinishDate ?? o.LastChanged, '');
  const chosen = orders.filter((o) => !o.ExcludeFromInvoice && !o.OrderHead?.IsInternalOrder && finished(o) >= from && finished(o) <= to);
  if (chosen.length > MAX_ORDERS) throw new HttpError(400, `Handyman has ${chosen.length} completed orders in this period. Choose a shorter period (at most ${MAX_ORDERS} orders).`);

  /** @param {any} o */
  const customerIdOf = (o) => Number(o.InvoiceCustomerReference?.Id || o.CustomerReference?.Id || 0);
  const customerIds = [...new Set(chosen.map(customerIdOf).filter((id) => id > 0))];
  /** @type {Array<() => Promise<void>>} */ const tasks = [];
  /** @type {Map<number, { regs: any[], mats: any[] }>} */ const details = new Map();
  /** @type {Map<number, string>} */ const customers = new Map();
  for (const o of chosen) {
    const id = Number(o.HSId);
    const fixed = num(o.OrderHead?.FixedPrice) > 0;
    const entry = { regs: /** @type {any[]} */ ([]), mats: /** @type {any[]} */ ([]) };
    details.set(id, entry);
    tasks.push(async () => { const r = await get(`/api/orders/${id}/salarycoderegistrations?pageSize=1000`); entry.regs = Array.isArray(r) ? r : []; });
    // A fixed price replaces labour and materials, so materials are only read for other orders.
    if (!fixed) tasks.push(async () => { const m = await get(`/api/orders/${id}/materials?pageSize=1000`); entry.mats = Array.isArray(m) ? m : []; });
  }
  for (const cid of customerIds) tasks.push(async () => { const c = await get(`/api/customers/${cid}`); customers.set(cid, String(c?.CustomerName ?? '').trim()); });
  for (let i = 0; i < tasks.length; i += CONCURRENCY) await Promise.all(tasks.slice(i, i + CONCURRENCY).map((t) => t()));

  /** @type {TradeRow[]} */ const rows = [];
  for (const o of chosen) {
    const id = Number(o.HSId);
    const { regs, mats } = details.get(id) ?? { regs: [], mats: [] };
    let hoursCents = 0;
    let labourMinor = 0;
    for (const r of regs) {
      if (r.Rejected) continue;
      if (Number(r.Unit) === 0) hoursCents += Math.round(num(r.Amount) * 100);
      if (!r.ExcludeFromInvoice) labourMinor += Math.round(num(r.Amount) * num(r.CustomerPrice) * 100);
    }
    let materialMinor = 0;
    for (const m of mats) {
      if (!m.ExcludeFromInvoice) materialMinor += Math.round(num(m.Quantity) * num(m.CustomerPrice) * 100);
    }
    const fixedMinor = Math.round(num(o.OrderHead?.FixedPrice) * 100);
    rows.push({
      ref: `HM-${id}`,
      date: finished(o),
      customerName: customers.get(customerIdOf(o)) || '—',
      description: String(o.OrderHead?.OrderName ?? o.Description ?? '').trim() || `Handyman order ${id}`,
      hours: hoursCents / 100,
      amountExVat: (fixedMinor > 0 ? fixedMinor : labourMinor + materialMinor) / 100,
      project: ORDER_TYPES[Number(o.OrderHead?.OrderType)] ?? 'Order',
    });
  }
  const billable = rows.filter((r) => r.hours > 0 || r.amountExVat > 0);
  if (billable.length === 0) throw new HttpError(400, `Handyman returned no completed orders with hours or amounts for ${from} to ${to}.`);
  return billable;
}

/**
 * Fetches issued Handyman invoices and credit notes for an invoice date range.
 * Docs: Swagger https://hmapi.gsgroup.io:19000/swagger/docs/v1, `Invoice_GetInvoices`: GET /api/invoices with
 * invoicetypes (0 = draft, 1 = invoice), startDate, endDate, exported, pageSize, startIndex and dateTimeBehaviour,
 * returning Invoice (Id, InvoiceNumber, InvoiceDate, DueDate, Description, TotalPrice, Vat, VatPercent, RoundOff, Kid,
 * ExportedDate, InvoiceType 0 = Invoice, 1 = CreditNote, 2 = Rentenota, 3 = InvoiceFee, CustomerReference, HoursList,
 * MaterialList, EquipmentServiceFeeList). Per unique customer GET /api/customers/{id} (CustomerName, VATNumber, Email).
 * At most 2 + 20 = 22 subrequests, 4 at a time.
 * @param {Record<string, string>} creds `baseUrl`, `apiKey`, `clientId`, `fromDate`, `toDate`, optional `includeExported` ('on')
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ clientId: string, invoices: HmInvoice[] }>}
 */
export async function fetchInvoices(creds, fetchImpl = fetch) {
  const { get, from, to, clientId } = handymanClient(creds, fetchImpl);
  /** @type {any[]} */ const raw = [];
  for (let page = 0; ; page++) {
    if (page === MAX_INVOICE_PAGES) throw new HttpError(400, `Handyman has more than ${MAX_INVOICE_PAGES * 100} invoices from ${from} to ${to}. Choose a shorter period.`);
    const query = new URLSearchParams({ invoicetypes: '1', startDate: `${from}T00:00:00`, endDate: `${to}T23:59:59`, pageSize: '100', startIndex: String(page * 100), dateTimeBehaviour: '0' });
    if (creds.includeExported !== 'on') query.set('exported', 'false');
    const batch = await get(`/api/invoices?${query}`);
    const items = Array.isArray(batch) ? batch : [];
    raw.push(...items);
    if (items.length < 100) break;
  }
  const inRange = raw.filter((i) => { const d = isoDate(i?.InvoiceDate, ''); return d >= from && d <= to; });
  if (inRange.length === 0) throw new HttpError(400, `Handyman returned no issued invoices dated ${from} to ${to}${creds.includeExported === 'on' ? '' : ' that are not yet exported'}.`);
  if (inRange.length > MAX_INVOICES) throw new HttpError(400, `Handyman has ${inRange.length} invoices in this period. Choose a shorter period (at most ${MAX_INVOICES}).`);
  const customerIds = [...new Set(inRange.map((i) => Number(i.CustomerReference?.Id ?? 0)).filter((id) => id > 0))];
  if (customerIds.length > MAX_INVOICE_CUSTOMERS) throw new HttpError(400, `These invoices have ${customerIds.length} different customers. Choose a shorter period (at most ${MAX_INVOICE_CUSTOMERS}).`);
  /** @type {Map<number, HmCustomer>} */ const customers = new Map();
  for (let i = 0; i < customerIds.length; i += CONCURRENCY) {
    await Promise.all(customerIds.slice(i, i + CONCURRENCY).map(async (cid) => {
      const c = await get(`/api/customers/${cid}`);
      customers.set(cid, { hmId: cid, name: String(c?.CustomerName ?? '').trim(), orgnr: extractNorwegianOrg(String(c?.VATNumber ?? '')), email: String(c?.Email ?? '').trim().toLowerCase() });
    }));
  }
  return { clientId, invoices: inRange.map((i) => mapInvoice(i, customers)).sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.number.localeCompare(b.number)) };
}

/**
 * Maps one Handyman Invoice to the amounts ReAI imports, or explains why it cannot be imported as is.
 * TotalPrice is read as the net amount, Vat as the VAT amount and RoundOff as payable rounding; the Swagger names them
 * without descriptions, so an invoice whose Vat is not VatPercent of TotalPrice (within 1 NOK) is blocked.
 * @param {any} inv
 * @param {Map<number, HmCustomer>} customers
 * @returns {HmInvoice}
 */
export function mapInvoice(inv, customers) {
  const type = Number(inv?.InvoiceType ?? 0);
  const ratePct = num(inv?.VatPercent);
  const sign = type === 1 && num(inv?.TotalPrice) > 0 ? -1 : 1;
  const netMinor = sign * Math.round(num(inv?.TotalPrice) * 100);
  const vatMinor = sign * Math.round(num(inv?.Vat) * 100);
  const roundMinor = sign * Math.round(num(inv?.RoundOff) * 100);
  const cid = Number(inv?.CustomerReference?.Id ?? 0);
  const customer = customers.get(cid) ?? { hmId: cid, name: '', orgnr: '', email: '' };
  const number = String(inv?.InvoiceNumber ?? '').trim();
  const issueDate = isoDate(inv?.InvoiceDate, '');
  const dueDate = isoDate(inv?.DueDate, '');
  /** @type {any[]} */
  const lines = [...(inv?.HoursList ?? []), ...(inv?.MaterialList ?? []), ...(inv?.EquipmentServiceFeeList ?? [])].filter((l) => l && !l.ExcludedFromInvoice);
  /** @type {string | null} */ let problem = null;
  if (type === 2 || type === 3) problem = type === 2 ? 'Interest notes are not imported.' : 'Invoice fee notes are not imported.';
  else if (!number || !issueDate) problem = 'Invoice has no number or date.';
  else if (netMinor === 0) problem = 'Invoice total is zero.';
  else if (lines.some((l) => Math.abs(num(l.VatPercent) - ratePct) > 0.001)) problem = 'Lines have different VAT rates. Book this invoice by hand.';
  else if (Math.abs(Math.round((netMinor * ratePct) / 100) - vatMinor) > 100) problem = `VAT ${formatMinor(vatMinor)} is not ${ratePct}% of ${formatMinor(netMinor)}. Check the invoice in Handyman.`;
  else if (netMinor > 0 && !dueDate) problem = 'Invoice has no due date.';
  else if (!customer.name) problem = 'The Handyman customer was not found.';
  return {
    id: Number(inv?.Id ?? 0),
    number,
    kind: netMinor < 0 ? 'creditNote' : 'invoice',
    issueDate,
    dueDate,
    description: String(inv?.Description ?? '').trim(),
    kid: String(inv?.Kid ?? '').trim(),
    ratePct,
    netMinor,
    vatMinor,
    roundMinor,
    customer,
    problem,
    vatCode: '',
    accountNumber: '',
  };
}

/**
 * ReAI invoice VAT code for a rate: output VAT for positive rates, exempt (then outside scope) for 0%.
 * @param {ReaiVatCode[]} codes
 * @param {number} ratePct
 * @returns {string}
 */
function invoiceVatCode(codes, ratePct) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0
    ? usable.find((c) => c.vatType === 'output_vat' && String(c.code) === (STANDARD_OUTPUT_CODES[ratePct] ?? '')) ?? usable.find((c) => c.vatType === 'output_vat')
    : usable.find((c) => c.vatType === 'exempt') ?? usable.find((c) => c.vatType === 'outside_scope');
  return match ? String(match.code) : '';
}

/** @type {HmInvoice[]} */
const SAMPLE_INVOICES = [
  { id: 30112, number: '30112', kind: 'invoice', issueDate: '2026-10-21', dueDate: '2026-11-04', description: 'Service ventilasjonsanlegg', kid: '0030112008', ratePct: 25, netMinor: 1245000, vatMinor: 311250, roundMinor: 0, customer: { hmId: 88, name: 'Senter Drift AS', orgnr: '', email: '' }, problem: null, vatCode: '3', accountNumber: '3000' },
  { id: 30119, number: '30119', kind: 'creditNote', issueDate: '2026-10-24', dueDate: '', description: 'Kreditnota for faktura 30101', kid: '', ratePct: 25, netMinor: -64000, vatMinor: -16000, roundMinor: 0, customer: { hmId: 91, name: 'Bergen Hotelldrift AS', orgnr: '', email: '' }, problem: null, vatCode: '3', accountNumber: '3000' },
];

/** @param {{ rows: Array<{ inv: HmInvoice, customerId: number, existingId: number | null }>, clientId: string, isSample?: boolean }} state */
function renderInvoices(state) {
  const ready = state.rows.filter((r) => !r.inv.problem && !r.existingId);
  const net = ready.reduce((s, r) => s + r.inv.netMinor, 0);
  const vat = ready.reduce((s, r) => s + r.inv.vatMinor, 0);
  return reaiCard({
    eyebrow: 'HANDYMAN INVOICES → REAI INVOICES',
    title: `${state.rows.length} issued invoices and credit notes`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length > 0 ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: `${state.rows.length - ready.length} already in ReAI or blocked` })}
        ${reaiMetric({ label: 'Net', value: `${formatMinor(net)} NOK`, detail: 'Ready invoices, credit notes negative' })}
        ${reaiMetric({ label: 'VAT', value: `${formatMinor(vat)} NOK`, detail: 'Taken from Handyman' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Number</th><th>Date</th><th>Customer</th><th class="num">Net</th><th class="num">VAT</th><th>Action</th></tr></thead>
        <tbody>${state.rows.map(({ inv, customerId, existingId }, idx) => html`<tr id="hm-i-${idx}">
          <td class="mono">${inv.kind === 'creditNote' ? 'CN ' : ''}${inv.number || '—'}</td><td class="mono">${inv.issueDate}</td>
          <td><strong>${inv.customer.name || '—'}</strong><br><span class="muted-note">${inv.description || 'Handyman invoice'}${inv.roundMinor ? ` · rounding ${formatMinor(inv.roundMinor)}` : ''}</span></td>
          <td class="num">${formatMinor(inv.netMinor)}</td><td class="num">${formatMinor(inv.vatMinor)}</td>
          <td>${existingId
            ? reaiBadge({ text: `Number already in ReAI (#${existingId})`, tone: 'neutral' })
            : inv.problem
              ? reaiBadge({ text: inv.problem, tone: 'warn' })
              : state.isSample
                ? html`<span class="muted-note">Demo only</span>`
                : html`<form hx-post="/app/handyman/import-invoice" hx-target="#hm-i-${idx}" hx-swap="outerHTML">
                    <input type="hidden" name="invoiceJson" value="${JSON.stringify(inv)}"><input type="hidden" name="clientId" value="${state.clientId}"><input type="hidden" name="customerId" value="${customerId}">
                    <button type="submit" class="button primary">${customerId > 0 ? 'Import invoice' : 'Create customer and import'}</button>
                  </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice is imported with its Handyman number, KID and due date and booked in ReAI (receivable, sales and VAT) on one line with the VAT rate from Handyman. ReAI does not send it to the customer again. Payments are matched in ReAI bank reconciliation.</p>`,
  });
}

/** @param {{ rows: Array<{ row: TradeRow, customerId: number | null }>, defaultCustomerId: number, employeeId: number, projectId: number, isSample?: boolean }} state */
function renderPreview(state) {
  const totalHours = state.rows.reduce((s, r) => s + r.row.hours, 0);
  const totalAmt = state.rows.reduce((s, r) => s + r.row.amountExVat, 0);
  return reaiCard({
    eyebrow: 'HANDYMAN → REAI ORDERS & TIMESHEETS',
    title: `${state.rows.length} completed orders`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: 'Ready to stage', tone: 'success' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Orders', value: String(state.rows.length), detail: 'Completed in Handyman' })}
        ${reaiMetric({ label: 'Total hours', value: `${totalHours.toFixed(2)} h`, detail: 'Hour salary codes only' })}
        ${reaiMetric({ label: 'Billable ex. VAT', value: `${formatMinor(Math.round(totalAmt * 100))} NOK`, detail: 'Fixed price, or labour and materials' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Ref</th><th>Date</th><th>Customer / Order</th><th class="num">Hours</th><th class="num">Ex. VAT</th><th>Action</th></tr></thead>
        <tbody>${state.rows.map(({ row, customerId }, idx) => {
          const cid = customerId ?? state.defaultCustomerId;
          return html`<tr id="hm-r-${idx}">
            <td class="mono">${row.ref}</td><td class="mono">${row.date}</td>
            <td><strong>${row.customerName}</strong><br><span class="muted-note">${row.project} · ${row.description}</span></td>
            <td class="num">${row.hours.toFixed(2)}</td><td class="num">${formatMinor(Math.round(row.amountExVat * 100))}</td>
            <td>${state.isSample
              ? html`<span class="muted-note">Demo only</span>`
              : html`<div class="inline-row">
                  ${row.amountExVat > 0 && cid > 0 ? html`<form hx-post="/app/handyman/create-order" hx-target="#hm-r-${idx}" hx-swap="outerHTML"><input type="hidden" name="ref" value="${row.ref}"><input type="hidden" name="date" value="${row.date}"><input type="hidden" name="description" value="${row.description}"><input type="hidden" name="amount" value="${row.amountExVat.toFixed(2)}"><input type="hidden" name="customerId" value="${cid}"><button type="submit" class="button primary">Stage order</button></form>` : ''}
                  ${row.hours > 0 && state.employeeId > 0 ? html`<form hx-post="/app/handyman/log-hours" hx-target="#hm-r-${idx}" hx-swap="outerHTML"><input type="hidden" name="date" value="${row.date}"><input type="hidden" name="hours" value="${row.hours.toFixed(2)}"><input type="hidden" name="description" value="[Handyman ${row.ref}] ${row.description}"><input type="hidden" name="employeeId" value="${state.employeeId}"><input type="hidden" name="projectId" value="${state.projectId}"><button type="submit" class="button secondary">Log hours</button></form>` : ''}
                  ${(row.amountExVat <= 0 || cid <= 0) && (row.hours <= 0 || state.employeeId <= 0) ? html`<span class="muted-note">Select customer or employee</span>` : ''}
                </div>`}</td>
          </tr>`;
        })}</tbody>
      </table></div>
    `,
  });
}

/**
 * Handles /app/handyman/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  const basePath = '/app/handyman';
  if (pathname === basePath && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${basePath}/`, request.url), 301);
  if (pathname === `${basePath}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    /** @type {SimpleRef[]} */ let customers = [];
    /** @type {SimpleRef[]} */ let employees = [];
    /** @type {SimpleRef[]} */ let projects = [];
    if (session && session.tenantId > 0) {
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const [c, e, p] = await Promise.all([
        reaiAll(env, '/api/customers', { ...auth, query: { archived: 'false' } }).catch(() => []),
        reaiRequest(env, '/api/employees', auth).catch(() => []),
        reaiAll(env, '/api/projects', auth).catch(() => []),
      ]);
      customers = /** @type {SimpleRef[]} */ (c);
      employees = Array.isArray(e) ? /** @type {SimpleRef[]} */ (e) : [];
      projects = /** @type {Array<SimpleRef & { archived?: boolean }>} */ (p).filter((x) => !x.archived);
    }
    const extraFields = html`<div class="mapping-grid">
      <div class="field"><label for="hm-cust">Fallback ReAI customer</label><select id="hm-cust" name="defaultCustomerId"><option value="0">${customers.length > 0 ? 'Match by name or choose…' : 'Connect to ReAI first'}</option>${customers.slice(0, 200).map((c) => html`<option value="${c.id}">${c.name}</option>`)}</select></div>
      <div class="field"><label for="hm-emp">ReAI employee (timesheets)</label><select id="hm-emp" name="employeeId"><option value="0">${employees.length > 0 ? 'Select employee…' : 'Connect to ReAI first'}</option>${employees.map((e) => html`<option value="${e.id}">${e.name}</option>`)}</select></div>
      <div class="field"><label for="hm-proj">ReAI project (optional)</label><select id="hm-proj" name="projectId"><option value="0">No project</option>${projects.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></div>
    </div>`;
    const body = html`
      <section class="app-intro"><p class="eyebrow">FIELD SERVICE</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-handyman-web', clientName: 'ReAI Handyman (Web)' })}
        ${renderApiFetchCard({
          basePath,
          targetId: 'hm-output',
          brand: BRAND,
          hint: 'The Handyman API runs on your own Handyman server. Your IT partner must publish it over https. The API key and client number are set in Handyman ControlCenter under Integration.',
          fields: [
            { name: 'baseUrl', label: 'Handyman API address', type: 'url', placeholder: 'https://hmapi.example.no' },
            { name: 'apiKey', label: 'Handyman API key', type: 'password', placeholder: 'apiKey' },
            { name: 'clientId', label: 'Handyman client number', placeholder: 'HandymanClientId' },
            { name: 'fromDate', label: 'Completed from', type: 'date', defaultValue: '$MONTH_START' },
            { name: 'toDate', label: 'Completed to', type: 'date', defaultValue: '$TODAY' },
          ],
          extraFields,
          sampleAction: true,
        })}
        <div id="hm-output" class="stack"></div>
        ${reaiCard({
          eyebrow: 'ISSUED INVOICES',
          title: 'Import invoices issued in Handyman',
          body: html`
            <p class="muted-note">For companies that invoice from Handyman: issued invoices and credit notes are booked in ReAI with their Handyman number, KID and due date. The API key and client number are used only for this request and are never stored.</p>
            <form class="stack" hx-post="${basePath}/fetch-invoices" hx-target="#hm-inv-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="hm-inv-baseUrl">Handyman API address</label><input id="hm-inv-baseUrl" name="baseUrl" type="url" required placeholder="https://hmapi.example.no"></div>
                <div class="field"><label for="hm-inv-apiKey">Handyman API key</label><input id="hm-inv-apiKey" name="apiKey" type="password" autocomplete="off" required placeholder="apiKey"></div>
                <div class="field"><label for="hm-inv-clientId">Handyman client number</label><input id="hm-inv-clientId" name="clientId" type="text" required placeholder="HandymanClientId"></div>
                <div class="field"><label for="hm-inv-from">Invoice date from</label><input id="hm-inv-from" name="fromDate" type="date" value="${new Date().toISOString().slice(0, 7)}-01" required></div>
                <div class="field"><label for="hm-inv-to">Invoice date to</label><input id="hm-inv-to" name="toDate" type="date" value="${new Date().toISOString().slice(0, 10)}" required></div>
              </div>
              <label class="check-row"><input type="checkbox" name="includeExported"> Include invoices Handyman has already exported to another accounting system</label>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch Handyman invoices</button>
                <button type="button" class="button secondary" hx-post="${basePath}/sample-invoices" hx-target="#hm-inv-output" hx-swap="innerHTML">Load sample invoices</button>
              </div>
            </form>
          `,
        })}
        <div id="hm-inv-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${basePath}/`, body }));
  }

  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${basePath}/sample`) {
    return htmlResponse(renderPreview({ rows: SAMPLE_ROWS.map((row) => ({ row, customerId: 1 })), defaultCustomerId: 1, employeeId: 1, projectId: 0, isSample: true }));
  }

  if (pathname === `${basePath}/sample-invoices`) {
    return htmlResponse(renderInvoices({ rows: SAMPLE_INVOICES.map((inv) => ({ inv, customerId: 1, existingId: null })), clientId: 'demo', isSample: true }));
  }

  try {
    const form = await request.formData();
    if (pathname === `${basePath}/fetch-invoices`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company || company.currencyCode !== 'NOK') throw new HttpError(400, 'Select a Norwegian (NOK) company in ReAI.');
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const [hm, custsRaw, codesRaw, accountsRaw, existingRaw] = await Promise.all([
        fetchInvoices(creds),
        reaiAll(env, '/api/customers', { ...auth, maxPages: 5 }),
        reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } }),
        reaiRequest(env, '/api/chart-of-accounts/accounts', { ...auth, query: { accountNumberPrefix: '3', limit: '500' } }),
        reaiAll(env, '/api/invoices', { ...auth, query: { startDate: isoDate(creds.fromDate), endDate: isoDate(creds.toDate) }, maxPages: 3 }),
      ]);
      const custs = /** @type {ReaiCustomer[]} */ (custsRaw);
      const codes = /** @type {ReaiVatCode[]} */ (codesRaw);
      const accounts = new Set(/** @type {Array<{ accountNumber: string }>} */ (accountsRaw).map((a) => String(a.accountNumber)));
      const existingByNumber = new Map(/** @type {Array<{ id: number, number?: string | null }>} */ (existingRaw).map((x) => [String(x.number ?? '').trim(), x.id]));
      /** @param {HmCustomer} c */
      const match = (c) => (c.orgnr && custs.find((x) => String(x.organizationNumber ?? '').replace(/\s+/g, '') === c.orgnr))
        || (c.email && custs.find((x) => [x.email, x.invoiceEmail].some((e) => String(e ?? '').trim().toLowerCase() === c.email)))
        || (c.name && custs.find((x) => String(x.name ?? '').trim().toLowerCase() === c.name.toLowerCase()))
        || null;
      const rows = hm.invoices.map((inv) => {
        if (!inv.problem) {
          const vatCode = invoiceVatCode(codes, inv.ratePct);
          const accountNumber = inv.ratePct > 0 ? '3000' : '3100';
          if (!vatCode) inv.problem = `ReAI has no invoice VAT code for ${inv.ratePct}% in this company.`;
          else if (!accounts.has(accountNumber)) inv.problem = `Revenue account ${accountNumber} is not available in ReAI.`;
          else Object.assign(inv, { vatCode, accountNumber });
        }
        return { inv, customerId: match(inv.customer)?.id ?? 0, existingId: existingByNumber.get(inv.number) ?? null };
      });
      return htmlResponse(renderInvoices({ rows, clientId: hm.clientId }));
    }
    if (pathname === `${basePath}/import-invoice`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company || company.currencyCode !== 'NOK') throw new HttpError(400, 'Select a Norwegian (NOK) company in ReAI.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const inv = /** @type {HmInvoice} */ (JSON.parse(String(form.get('invoiceJson') ?? '{}')));
      const clientId = String(form.get('clientId') ?? '').trim().slice(0, 50);
      let customerId = Number(form.get('customerId') ?? '0');
      const isDate = (/** @type {unknown} */ d) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(d));
      if (!clientId || !(inv.id > 0) || !inv.number || !isDate(inv.issueDate) || !Number.isInteger(inv.netMinor) || inv.netMinor === 0 || !Number.isInteger(inv.vatMinor) || !Number.isInteger(inv.roundMinor)
        || !/^[0-9]{1,2}$/.test(String(inv.vatCode)) || !/^3[0-9]{3}$/.test(String(inv.accountNumber)) || (inv.netMinor > 0 && !isDate(inv.dueDate))) {
        throw new HttpError(400, 'Fetch the Handyman invoices again.');
      }
      const externalReference = `handyman-${clientId}-invoice-${inv.id}`.slice(0, 100);
      const existing = /** @type {{ items?: Array<{ id: number | null, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
      const dup = existing.items?.find((x) => x.id);
      const cells = html`<td class="mono">${inv.kind === 'creditNote' ? 'CN ' : ''}${inv.number}</td><td class="mono">${inv.issueDate}</td><td>${inv.customer?.name ?? ''}</td><td class="num">${formatMinor(inv.netMinor)}</td><td class="num">${formatMinor(inv.vatMinor)}</td>`;
      if (dup?.invoiceId) {
        return htmlResponse(html`<tr>${cells}<td>${reaiBadge({ text: 'Already imported', tone: 'warn' })} <a href="${reaiOrigin(env)}/invoice/${dup.invoiceId}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Invoice ${dup.invoiceNumber ?? ''} ↗</a></td></tr>`);
      }
      if (customerId <= 0) {
        const c = inv.customer;
        const name = String(c?.name ?? '').trim();
        if (!name) throw new HttpError(400, 'The Handyman customer has no name.');
        /** @param {Record<string, string>} query */
        const find = async (query) => /** @type {{ items?: Array<{ id: number | null }> }} */ (await reaiRequest(env, '/api/customers', { ...auth, query: { ...query, pageSize: '1' } })).items?.[0]?.id ?? 0;
        customerId = (c.orgnr ? await find({ organizationNumber: c.orgnr }) : 0) || (c.email ? await find({ email: c.email }) : 0);
        if (customerId <= 0) {
          const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', { ...auth, method: 'POST', body: { name: name.slice(0, 200), privateContact: !c.orgnr, ...(c.orgnr ? { organizationNumber: c.orgnr } : {}), ...(c.email ? { email: c.email } : {}), countryCode: 'NO' } }));
          customerId = created.id;
        }
      }
      const net = inv.netMinor / 100;
      const itemName = (inv.description || `Handyman invoice ${inv.number}`).slice(0, 200);
      const daysUntilDue = inv.netMinor > 0 ? Math.max(0, Math.round((Date.parse(`${inv.dueDate}T00:00:00Z`) - Date.parse(`${inv.issueDate}T00:00:00Z`)) / 86_400_000)) : 0;
      const orderId = dup?.id ?? /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
        ...auth,
        method: 'POST',
        body: { customerId, currencyCode: 'NOK', daysUntilDue, issueDate: inv.issueDate, orderDate: inv.issueDate, externalReference, sendEhf: false, comment: `Handyman invoice ${inv.number}`, orderLines: [{ itemName, quantity: 1, unitPrice: net, vatCode: inv.vatCode }] },
      })).id;
      const imported = /** @type {{ id: number, number?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
        ...auth,
        method: 'POST',
        body: {
          source: 'handyman',
          sourceInstance: clientId,
          externalId: String(inv.id),
          number: inv.number,
          customerId,
          issueDate: inv.issueDate,
          ...(inv.netMinor > 0 ? { dueDate: inv.dueDate } : {}),
          ...(inv.kid ? { paymentReference: inv.kid } : {}),
          ...(inv.roundMinor ? { payableRoundingAmount: inv.roundMinor / 100 } : {}),
          accounting: 'book',
          automaticRemindersEnabled: false,
          comment: `Imported from Handyman invoice ${inv.number}.`,
          orderId,
          snapshotLines: [{ orderId, itemName, quantity: 1, unitPrice: net, netAmount: net, taxAmount: inv.vatMinor / 100, vatCode: inv.vatCode, accountNumber: inv.accountNumber }],
        },
      }));
      return htmlResponse(html`<tr>${cells}<td>${reaiBadge({ text: `Booked #${imported.id}`, tone: 'success' })} <a href="${reaiOrigin(env)}/invoice/${imported.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open in ReAI ↗</a></td></tr>`);
    }
    if (pathname === `${basePath}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      const parsed = await fetchApi(creds);
      const session = await readSession(env, request);
      /** @type {SimpleRef[]} */ let custs = [];
      if (session && session.tenantId > 0) {
        custs = /** @type {SimpleRef[]} */ (await reaiAll(env, '/api/customers', { token: session.accessToken, tenantId: session.tenantId, query: { archived: 'false' } }).catch(() => []));
      }
      const byName = new Map(custs.map((c) => [c.name.trim().toLowerCase(), c.id]));
      return htmlResponse(renderPreview({
        rows: parsed.map((row) => ({ row, customerId: byName.get(row.customerName.trim().toLowerCase()) ?? null })),
        defaultCustomerId: Number(form.get('defaultCustomerId') ?? '0'),
        employeeId: Number(form.get('employeeId') ?? '0'),
        projectId: Number(form.get('projectId') ?? '0'),
      }));
    }
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
    if (pathname === `${basePath}/create-order`) {
      const ref = String(form.get('ref') ?? '').trim();
      const date = String(form.get('date') ?? '').slice(0, 10);
      const description = String(form.get('description') ?? BRAND).trim().slice(0, 255);
      const amount = Number(form.get('amount') ?? '0');
      const customerId = Number(form.get('customerId') ?? '0');
      if (!ref || customerId <= 0 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || !(amount > 0)) throw new HttpError(400, 'A customer, date and positive amount are required.');
      const externalReference = `handyman-${ref}`.slice(0, 100);
      const existing = /** @type {{ items?: Array<{ id: number }> }} */ (await reaiRequest(env, '/api/orders', { token: session.accessToken, tenantId: session.tenantId, query: { externalReference, status: 'all', pageSize: '1' } }));
      const dup = existing.items?.[0];
      if (dup) {
        const dupUrl = `${reaiOrigin(env)}/order/${dup.id}?tenantId=${session.tenantId}`;
        return htmlResponse(html`<tr><td class="mono">${ref}</td><td class="mono">${date}</td><td>${description}</td><td class="num">—</td><td class="num">${formatMinor(Math.round(amount * 100))}</td><td>${reaiBadge({ text: 'Already in ReAI', tone: 'warn' })} <a href="${dupUrl}" target="_blank" rel="noopener">Order #${dup.id} ↗</a></td></tr>`);
      }
      const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', { token: session.accessToken, tenantId: session.tenantId, method: 'POST', body: { customerId, currencyCode: 'NOK', daysUntilDue: 14, issueDate: date, orderDate: date, externalReference, comment: `Handyman ${ref}`, orderLines: [{ itemName: description, quantity: 1, unitPrice: Number(amount.toFixed(2)) }] } }));
      const url = `${reaiOrigin(env)}/order/${created.id}?tenantId=${session.tenantId}`;
      return htmlResponse(html`<tr><td class="mono">${ref}</td><td class="mono">${date}</td><td>${description}</td><td class="num">—</td><td class="num">${formatMinor(Math.round(amount * 100))}</td><td><a href="${url}" target="_blank" rel="noopener">Order #${created.id} ↗</a></td></tr>`);
    }
    if (pathname === `${basePath}/log-hours`) {
      const date = String(form.get('date') ?? '').slice(0, 10);
      const hours = Number(form.get('hours') ?? '0');
      const employeeId = Number(form.get('employeeId') ?? '0');
      const projectId = Number(form.get('projectId') ?? '0');
      const comment = String(form.get('description') ?? BRAND).slice(0, 1000);
      if (employeeId <= 0 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || !(hours >= 0.01 && hours <= 24)) throw new HttpError(400, 'Valid employee, date and hours (0.01 to 24) are required. Split orders over 24 hours by day in ReAI.');
      const marker = comment.match(/^\[Handyman [^\]]+\]/)?.[0] ?? '';
      if (marker) {
        const logged = /** @type {Array<{ id: number, comment?: string | null }>} */ (await reaiRequest(env, '/api/timesheets', { token: session.accessToken, tenantId: session.tenantId, query: { employeeId: String(employeeId), startDate: date, endDate: date } }));
        const dup = Array.isArray(logged) ? logged.find((t) => typeof t.comment === 'string' && t.comment.startsWith(marker)) : undefined;
        if (dup) return htmlResponse(html`<tr><td class="mono">—</td><td class="mono">${date}</td><td>${comment}</td><td class="num">${hours.toFixed(2)}</td><td>${reaiBadge({ text: `Already logged #${dup.id}`, tone: 'warn' })}</td></tr>`);
      }
      const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/timesheets', { token: session.accessToken, tenantId: session.tenantId, method: 'POST', body: { employeeId, date, hours: Number(hours.toFixed(2)), ...(projectId > 0 ? { projectId } : {}), comment } }));
      return htmlResponse(html`<tr><td class="mono">—</td><td class="mono">${date}</td><td>${comment}</td><td class="num">${hours.toFixed(2)}</td><td class="num">—</td><td>${reaiBadge({ text: `Logged #${created.id}`, tone: 'success' })}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: 'Handyman error', body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
