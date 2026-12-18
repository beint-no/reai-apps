// @ts-check
import { fetchJson, num } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ id: number, number: string, customer: string, invoiceDate: string, netMinor: number, currencySymbol: string, exported: boolean, ownerId: string }} InvoiceSummary
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, discount: number, vatPercent: number, netMinor: number }} InvoiceLine
 * @typedef {{ name: string, orgnr: string, email: string, address: string, zip: string, city: string, countryCode: string }} InvoiceCustomer
 * @typedef {{ id: number, number: string, invoiceDate: string, dueDate: string, paymentCode: string, currency: string, netMinor: number, vatMinor: number, grossMinor: number, reference: string, note: string, customer: InvoiceCustomer, lines: InvoiceLine[], problem: string }} InvoiceDetail
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'prodsys';
const BRAND = 'ProdSys';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'ProdSys Invoices to ReAI';
const LEAD = 'Fetch the invoices issued in ProdSys for a period and import each one into ReAI with its ProdSys number, lines, VAT and customer.';
const API = 'https://app.prodsys.com/api';
/** Order category id of issued invoices in ProdSys (the "Faktura" category; checked against GET /orders/categories). */
const INVOICE_CATEGORY = 'Faktura';
const PAGE_SIZE = 500;
const MAX_PAGES = 4;

/** @param {unknown} v */
const minor = (v) => Math.round(num(v) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) && !v.startsWith('0001') ? v.slice(0, 10) : '');
/** @param {string} token */
const headers = (token) => ({ 'x-token': token, accept: 'application/json' });

/**
 * Lists invoices issued in ProdSys in a date range.
 * Docs: https://app.prodsys.com/api/swagger/v1/swagger.json (ProdSys API v1, server /api, security scheme X-Token header):
 * GET /orders/categories (OrderCategory id/type) and GET /orders (CategoryId, From, To, IncludeCompleted, Number, Size;
 * returns OrderSummaryWithUserCapabilitiesIPagedList { items, maxItems }).
 * @param {Record<string, string>} creds `token`, `from`, `to` (YYYY-MM-DD)
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<InvoiceSummary[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const token = (creds.token ?? '').trim();
  if (!token) throw new HttpError(400, 'Enter the ProdSys API token.');
  const from = day(creds.from);
  const to = day(creds.to);
  if (!from || !to || from > to) throw new HttpError(400, 'Choose a valid period (from date on or before to date).');
  const categories = /** @type {Array<{ id?: string }>} */ (await fetchJson(`${API}/orders/categories?OnlyAccessible=true`, { headers: headers(token) }, BRAND, fetchImpl));
  if (!Array.isArray(categories) || !categories.some((c) => c?.id === INVOICE_CATEGORY)) {
    throw new HttpError(400, 'The ProdSys API account has no access to invoices. Give it a role with access to invoices and try again.');
  }
  /** @type {Map<number, InvoiceSummary>} */
  const found = new Map();
  let total = Infinity;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const q = new URLSearchParams({ CategoryId: INVOICE_CATEGORY, From: `${from}T00:00:00`, To: `${to}T23:59:59`, IncludeCompleted: 'true', Number: String(page), Size: String(PAGE_SIZE) });
    const data = await fetchJson(`${API}/orders?${q}`, { headers: headers(token) }, BRAND, fetchImpl);
    /** @type {any[]} */ const items = Array.isArray(data?.items) ? data.items : [];
    total = Number(data?.maxItems ?? items.length);
    for (const o of items) {
      const id = Number(o?.id ?? 0);
      const invoiceDate = day(o?.invoiceDate) || day(o?.date);
      if (!id || o?.categoryId !== INVOICE_CATEGORY || !o?.categoryNumber || !invoiceDate || invoiceDate < from || invoiceDate > to) continue;
      found.set(id, {
        id,
        number: String(o.categoryNumber),
        customer: String(o?.customerName ?? '').trim(),
        invoiceDate,
        netMinor: minor(o?.netAmount),
        currencySymbol: String(o?.currencySymbol ?? '').trim(),
        exported: Boolean(o?.isExported),
        ownerId: o?.ownerId ? String(o.ownerId) : '',
      });
    }
    if (items.length < PAGE_SIZE || page * PAGE_SIZE >= total) {
      return [...found.values()].sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || Number(a.number) - Number(b.number));
    }
  }
  throw new HttpError(400, `${BRAND} has more than ${MAX_PAGES * PAGE_SIZE} invoices in this period. Choose a shorter period.`);
}

/**
 * Reads one invoice with lines, customer, currency and totals.
 * Docs: GET /orders/{id} (OrderWithUserCapabilities: categoryNumber, invoiceDate, paymentDate, paymentCode, currency.code,
 * customer (Contact), invoiceAddress (ContactAddress), summary (OrderSummary netPriceCurrency/vatCurrency/grossPriceCurrency),
 * orderLines (OrderLineSummary qty, description, unitPriceCurrency, netUnitCurrency, discountPercentage, vatRatePercent, header)).
 * @param {string} token
 * @param {number} id
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<InvoiceDetail>}
 */
export async function fetchInvoice(token, id, fetchImpl = fetch) {
  const o = await fetchJson(`${API}/orders/${id}`, { headers: headers(token) }, BRAND, fetchImpl);
  return mapInvoice(o);
}

/**
 * @param {any} o OrderWithUserCapabilities
 * @returns {InvoiceDetail}
 */
export function mapInvoice(o) {
  const currency = String(o?.currency?.code ?? o?.summary?.currencyCode ?? '').trim().toUpperCase();
  const netMinor = minor(o?.summary?.netPriceCurrency);
  const vatMinor = minor(o?.summary?.vatCurrency);
  const grossMinor = minor(o?.summary?.grossPriceCurrency);
  /** @type {any[]} */ const raw = (Array.isArray(o?.orderLines) ? o.orderLines : []).filter((/** @type {any} */ l) => !l?.header && (num(l?.qty) !== 0 || num(l?.netUnitCurrency) !== 0));
  /** @type {InvoiceLine[]} */
  const lines = raw.map((l) => {
    const qty = Math.round(num(l?.qty) * 100) / 100;
    const lineNet = Math.round(qty * num(l?.netUnitCurrency) * 100);
    const unit = Math.round(num(l?.unitPriceCurrency) * 100) / 100;
    const disc = num(l?.discountPercentage);
    const name = String(l?.description || l?.articleDescription || l?.articleNumber || 'Item').trim();
    const exact = Number.isInteger(disc) && disc >= 0 && disc <= 100 && Number.isInteger(qty * 100) && Math.round(unit * qty * (100 - disc)) === lineNet;
    return {
      itemName: (exact ? name : `${name} (${qty})`).slice(0, 200),
      quantity: exact ? qty : 1,
      unitPrice: exact ? unit : lineNet / 100,
      discount: exact ? disc : 0,
      vatPercent: num(l?.vatRatePercent),
      netMinor: lineNet,
    };
  });
  const lineNet = lines.reduce((s, l) => s + l.netMinor, 0);
  const lineVat = lines.reduce((s, l) => s + Math.round((l.netMinor * l.vatPercent) / 100), 0);
  const invoiceDate = day(o?.invoiceDate) || day(o?.date);
  const paymentDate = day(o?.paymentDate);
  const addr = o?.invoiceAddress ?? o?.customer?.invoiceAddress ?? o?.customer?.postAddress ?? {};
  const orgnr = extractNorwegianOrg(String(o?.customer?.organizationNumber ?? o?.customerVATNumber ?? ''));
  const countryCode = String(addr?.countryCode ?? '').trim().toUpperCase() || (orgnr ? 'NO' : '');
  let problem = '';
  if (!o?.categoryNumber) problem = 'Not issued yet (no invoice number)';
  else if (!/^[A-Z]{3}$/.test(currency)) problem = 'Invoice has no currency';
  else if (lines.length === 0) problem = 'No lines';
  else if (Math.abs(lineNet - netMinor) > lines.length) problem = 'Lines do not add up to the invoice total';
  else if (Math.abs(lineVat - vatMinor) > lines.length) problem = 'VAT does not match the line rates';
  else if (!/^[A-Z]{2}$/.test(countryCode)) problem = 'Customer has no country; create the customer in ReAI first';
  return {
    id: Number(o?.id ?? 0),
    number: o?.categoryNumber ? String(o.categoryNumber) : '',
    invoiceDate,
    dueDate: paymentDate && paymentDate >= invoiceDate ? paymentDate : '',
    paymentCode: String(o?.paymentCode ?? '').trim(),
    currency,
    netMinor,
    vatMinor,
    grossMinor,
    reference: String(o?.customerReference ?? o?.customerContactPersonName ?? '').trim(),
    note: String(o?.name ?? '').trim(),
    customer: {
      name: String(o?.customer?.name ?? o?.customerName ?? '').trim(),
      orgnr,
      email: String(o?.customer?.invoiceEmail || o?.customer?.email || '').trim(),
      address: String(addr?.address ?? '').trim(),
      zip: String(addr?.postCode ?? '').trim(),
      city: String(addr?.city ?? '').trim(),
      countryCode,
    },
    lines,
    problem,
  };
}

/** @param {VatCode[]} codes @param {number} ratePct */
function lineVatCode(codes, ratePct) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0 ? usable.find((c) => c.vatType === 'output_vat') : usable.find((c) => c.vatType === 'exempt') ?? usable.find((c) => c.vatType === 'outside_scope') ?? usable.find((c) => c.vatType === 'output_vat');
  if (!match) throw new HttpError(400, `ReAI has no invoice VAT code for ${ratePct}% in this company.`);
  return match.code;
}

/**
 * Finds the ReAI customer by organization number, then email, then exact name, or creates it.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {InvoiceCustomer} c
 */
async function ensureCustomer(env, auth, c) {
  if (!c.name) throw new HttpError(400, 'The ProdSys invoice has no customer name.');
  /** @param {Record<string, string>} query */
  const find = async (query) => /** @type {{ items: Array<{ id: number | null, name?: string | null }> }} */ (await reaiRequest(env, '/api/customers', { ...auth, query: { ...query, pageSize: '20' } })).items;
  const byOrg = c.orgnr ? (await find({ organizationNumber: c.orgnr }))[0] : undefined;
  if (byOrg?.id) return { id: byOrg.id, created: false };
  const byEmail = c.email ? (await find({ email: c.email }))[0] : undefined;
  if (byEmail?.id) return { id: byEmail.id, created: false };
  if (!c.orgnr && !c.email) {
    const byName = (await find({ name: c.name })).find((x) => String(x.name ?? '').trim().toLowerCase() === c.name.toLowerCase());
    if (byName?.id) return { id: byName.id, created: false };
  }
  const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/customers', {
    ...auth,
    method: 'POST',
    body: {
      name: c.name.slice(0, 200),
      privateContact: !c.orgnr,
      ...(c.orgnr ? { organizationNumber: c.orgnr } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
      ...(c.zip ? { postalCode: c.zip } : {}),
      ...(c.city ? { city: c.city } : {}),
      countryCode: c.countryCode,
    },
  }));
  return { id: created.id, created: true };
}

/** @type {InvoiceSummary[]} */
const SAMPLE = [
  { id: 8812, number: '10431', customer: 'Fjordstål AS', invoiceDate: '2026-10-07', netMinor: 4875000, currencySymbol: 'kr', exported: false, ownerId: '' },
  { id: 8820, number: '10432', customer: 'Nordvik Bygg AS', invoiceDate: '2026-10-09', netMinor: 1236000, currencySymbol: 'kr', exported: true, ownerId: '' },
  { id: 8834, number: '10433', customer: 'Fjordstål AS', invoiceDate: '2026-10-15', netMinor: -125000, currencySymbol: 'kr', exported: false, ownerId: '' },
];

/** @param {{ invoices: InvoiceSummary[], token: string, isSample: boolean, from: string, to: string }} state */
function renderPreview(state) {
  const net = state.invoices.reduce((s, i) => s + i.netMinor, 0);
  const exported = state.invoices.filter((i) => i.exported).length;
  return reaiCard({
    eyebrow: 'PRODSYS INVOICES → REAI',
    title: `${state.from} to ${state.to}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${state.invoices.length} invoices`, tone: state.invoices.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Invoices', value: String(state.invoices.length), detail: 'Issued in ProdSys in the period' })}
        ${reaiMetric({ label: 'Total excl. VAT', value: formatMinor(net), detail: 'Credit notes count negative' })}
        ${reaiMetric({ label: 'Exported by ProdSys', value: String(exported), detail: 'Already sent to another accounting system' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th class="num">Excl. VAT</th><th>ProdSys export</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i) => html`<tr id="${SLUG}-row-${i.id}">
          <td class="mono">${i.invoiceDate}</td><td class="mono">${i.number}</td><td>${i.customer}</td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currencySymbol}</td>
          <td>${i.exported ? reaiBadge({ text: 'Exported', tone: 'warn' }) : reaiBadge({ text: 'Not exported' })}</td>
          <td>${state.isSample
            ? html`<span class="muted-note">Demo only</span>`
            : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${i.id}" hx-swap="outerHTML">
                <input type="hidden" name="orderId" value="${i.id}"><input type="hidden" name="ownerId" value="${i.ownerId}"><input type="hidden" name="token" value="${state.token}">
                <button type="submit" class="button primary">Import invoice</button>
              </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice is imported into ReAI with its ProdSys number and KID, its lines excluding VAT and the ReAI output VAT code for each rate, and booked by ReAI. A negative total is imported as a credit note. An invoice marked as exported has already gone to another accounting system from ProdSys; import it only if that system is not keeping the books.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample ProdSys invoices loaded. Connect to ReAI and fetch with your API token above.' }) : ''}
    `,
  });
}

/**
 * Handles /app/prodsys/* routes.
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
      <section class="app-intro"><p class="eyebrow">MANUFACTURING ERP</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE PRODSYS API',
          title: 'Fetch issued invoices',
          body: html`<p class="muted-note">In ProdSys add an employee for the API under Contacts, Employees. Then open System, User, add that employee as an active user, give it the Web API USER role and access to invoices, set an expiry date and click Generate token. The token is used only for these requests and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="ps-token">ProdSys API token</label><input id="ps-token" name="token" type="password" autocomplete="off" required></div>
                <div class="field"><label for="ps-from">Invoice date from</label><input id="ps-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="ps-to">Invoice date to</label><input id="ps-to" name="to" type="date" value="${today}" required></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from ProdSys</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, token: '', isSample: true, from: '2026-10-01', to: '2026-10-31' }));
  try {
    const form = await request.formData();
    const token = String(form.get('token') ?? '').trim();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const from = String(form.get('from') ?? '');
      const to = String(form.get('to') ?? '');
      const invoices = await fetchApi({ token, from, to });
      if (invoices.length === 0) throw new HttpError(400, `ProdSys has no issued invoices dated ${from} to ${to}.`);
      return htmlResponse(renderPreview({ invoices, token, isSample: false, from, to }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const id = Number(form.get('orderId') ?? '0');
      if (!Number.isInteger(id) || id <= 0 || !token) throw new HttpError(400, 'Fetch the invoices from ProdSys again.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const externalReference = `prodsys-invoice-${id}`;
      const [inv, existing] = await Promise.all([
        fetchInvoice(token, id),
        /** @type {Promise<{ items: Array<{ id: number | null, number: string, invoiceId?: number | null, invoiceNumber?: string | null }> }>} */ (reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } })),
      ]);
      const dup = existing.items[0];
      if (dup?.id && dup.invoiceId) {
        return htmlResponse(html`<tr><td colspan="6">${reaiBadge({ text: `Already in ReAI as invoice ${dup.invoiceNumber ?? ''}`, tone: 'warn' })} <a href="${reaiOrigin(env)}/invoice/${dup.invoiceId}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open ↗</a></td></tr>`);
      }
      if (inv.problem) throw new HttpError(400, `ProdSys invoice ${inv.number || id}: ${inv.problem}.`);
      const credit = inv.grossMinor < 0 || (inv.grossMinor === 0 && inv.netMinor < 0);
      const [codes, settings] = await Promise.all([
        /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } })),
        /** @type {Promise<{ daysUntilDue: number }>} */ (reaiRequest(env, '/api/invoice-settings', auth)),
      ]);
      const issueDate = inv.invoiceDate;
      const dueDays = credit ? 0 : inv.dueDate ? Math.round((Date.parse(inv.dueDate) - Date.parse(issueDate)) / 86_400_000) : Number(settings?.daysUntilDue ?? 14) || 14;
      /** @type {{ id: number, number: string }} */
      let order;
      let createdCustomer = false;
      if (dup?.id) {
        order = { id: dup.id, number: dup.number };
      } else {
        const customer = await ensureCustomer(env, auth, inv.customer);
        createdCustomer = customer.created;
        order = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/orders', {
          ...auth,
          method: 'POST',
          body: {
            customerId: customer.id,
            currencyCode: inv.currency,
            daysUntilDue: dueDays,
            issueDate,
            orderDate: issueDate,
            externalReference,
            ...(inv.reference ? { buyerReference: inv.reference.slice(0, 200) } : {}),
            ...(inv.note ? { comment: inv.note.slice(0, 500) } : {}),
            orderLines: inv.lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, ...(l.discount ? { discount: l.discount } : {}), vatCode: lineVatCode(codes, l.vatPercent) })),
          },
        }));
      }
      const invoice = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
        ...auth,
        method: 'POST',
        body: {
          source: 'prodsys',
          sourceInstance: String(form.get('ownerId') ?? '').trim() || 'prodsys',
          externalId: String(inv.id),
          number: inv.number,
          issueDate,
          ...(credit ? {} : { dueDate: new Date(Date.parse(issueDate) + dueDays * 86_400_000).toISOString().slice(0, 10) }),
          ...(inv.paymentCode && inv.paymentCode !== inv.number ? { paymentReference: inv.paymentCode } : {}),
          accounting: 'book',
          orderId: order.id,
        },
      }));
      const href = invoice.webUrl ?? `${reaiOrigin(env)}/invoice/${invoice.id}?tenantId=${session.tenantId}`;
      return htmlResponse(html`<tr><td colspan="6">${reaiBadge({ text: `Imported ${credit ? 'credit note' : 'invoice'} ${inv.number}`, tone: 'success' })} <a href="${href}" target="_blank" rel="noopener">Invoice ${invoice.number} ↗</a>${createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
