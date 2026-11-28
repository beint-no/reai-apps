// @ts-check
import { assertPublicHttpsUrl, isoDate, num, retryAfterSeconds } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * Amounts are signed minor units in the invoice currency: credit notes are negative.
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, discount: number, netMinor: number, vatMinor: number, ratePct: number, noTax: boolean }} OdooLine
 * @typedef {{ name: string, orgnr: string, email: string, address: string, address2: string, zip: string, city: string, countryCode: string, isCompany: boolean }} OdooCustomer
 * @typedef {{ id: number, number: string, isCredit: boolean, issueDate: string, dueDate: string, currency: string, netMinor: number, vatMinor: number, totalMinor: number, roundingMinor: number, paymentReference: string, paymentState: string, customer: OdooCustomer, lines: OdooLine[], problem: string }} OdooInvoice
 * @typedef {{ origin: string, database: string, apiKey: string }} OdooConn
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'odoo';
const BRAND = 'Odoo';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Odoo Invoices to ReAI';
const LEAD = 'Fetch posted Odoo customer invoices and credit notes for a period and import each one into ReAI with the Odoo number, lines, VAT and currency.';
const MAX_INVOICES = 200;
const MAX_LINES = 5000;

const MOVE_FIELDS = ['name', 'move_type', 'invoice_date', 'invoice_date_due', 'commercial_partner_id', 'currency_id', 'amount_untaxed', 'amount_tax', 'amount_total', 'payment_reference', 'payment_state'];
const LINE_FIELDS = ['move_id', 'display_type', 'name', 'quantity', 'discount', 'price_subtotal', 'price_total', 'tax_ids'];
const TAX_FIELDS = ['name', 'amount', 'amount_type', 'type_tax_use'];
const PARTNER_FIELDS = ['name', 'vat', 'company_registry', 'email', 'street', 'street2', 'zip', 'city', 'country_code', 'is_company'];

/** @param {unknown} v */
const minor = (v) => Math.round(num(v) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) ? v : '');
/** @param {unknown} v Odoo returns `false` for empty fields. */
const str = (v) => (typeof v === 'string' ? v.trim() : '');
/** @param {unknown} m2o Many2one read value `[id, display_name]` or `false`. */
const m2oId = (m2o) => (Array.isArray(m2o) && typeof m2o[0] === 'number' ? m2o[0] : 0);
/** @param {unknown} m2o */
const m2oName = (m2o) => (Array.isArray(m2o) && typeof m2o[1] === 'string' ? m2o[1].trim() : '');

/**
 * Validates the connection form: the database address must be a public https host.
 * @param {Record<string, string>} creds `baseUrl`, `database` (optional), `apiKey`
 * @returns {OdooConn}
 */
export function connection(creds) {
  const apiKey = (creds.apiKey ?? '').trim();
  if (!apiKey) throw new HttpError(400, 'Enter your Odoo API key.');
  const raw = (creds.baseUrl ?? '').trim();
  if (!raw) throw new HttpError(400, 'Enter the address of your Odoo database, for example https://mycompany.odoo.com.');
  const url = assertPublicHttpsUrl(raw);
  const database = (creds.database ?? '').trim();
  if (database && !/^[A-Za-z0-9_.-]{1,63}$/.test(database)) throw new HttpError(400, 'Enter a valid Odoo database name, or leave it empty.');
  return { origin: url.origin, database, apiKey };
}

/**
 * Calls one model method through the JSON-2 API.
 * Docs: https://www.odoo.com/documentation/19.0/developer/reference/external_api.html
 * (POST /json/2/<model>/<method>, Authorization: bearer <API key>, optional X-Odoo-Database, named method parameters).
 * @param {OdooConn} conn
 * @param {string} model
 * @param {string} method
 * @param {Record<string, unknown>} params
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<any>}
 */
async function odooCall(conn, model, method, params, fetchImpl) {
  const res = await fetchImpl(`${conn.origin}/json/2/${model}/${method}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${conn.apiKey}`,
      'content-type': 'application/json; charset=utf-8',
      accept: 'application/json',
      'user-agent': 'ReAI Apps (apps.reai.no)',
      ...(conn.database ? { 'x-odoo-database': conn.database } : {}),
    },
    body: JSON.stringify(params),
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status >= 300 && res.status < 400) throw new HttpError(400, `${BRAND} redirected the request. Use the database address, for example https://mycompany.odoo.com.`);
  if (res.status === 429) {
    const wait = retryAfterSeconds(res);
    throw new HttpError(429, `${BRAND} rate limit reached.${wait ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
  }
  if (!res.ok) {
    let message = '';
    try {
      const body = /** @type {{ message?: unknown }} */ (await res.json());
      if (typeof body.message === 'string') message = body.message.slice(0, 300);
    } catch {
      // Non-JSON error body.
    }
    if (res.status === 401) throw new HttpError(400, `${BRAND} rejected the API key${message ? ` (${message})` : ''}. Create a new key under My Preferences, Security.`);
    if (res.status === 404) throw new HttpError(400, `${BRAND} has no JSON-2 API at this address. It needs Odoo 19 or later and the Custom plan on Odoo Online; check the address and database name.`);
    if (res.status === 403) throw new HttpError(400, `${BRAND} denied access to ${model}${message ? ` (${message})` : ''}. The API user needs read access to Invoicing.`);
    throw new HttpError(400, `${BRAND} returned HTTP ${res.status}${message ? `: ${message}` : ''}.`);
  }
  return res.json();
}

/**
 * Builds one invoice from Odoo records. Product lines carry the price excluding VAT (price_subtotal) and the line VAT
 * (price_total − price_subtotal). Cash rounding lines become the payable rounding amount.
 * @param {any} move account.move record
 * @param {any[]} moveLines account.move.line records of this move
 * @param {Map<number, any>} taxes account.tax records by id
 * @param {any} partner res.partner record (commercial partner) or undefined
 * @returns {OdooInvoice}
 */
export function buildInvoice(move, moveLines, taxes, partner) {
  const isCredit = move?.move_type === 'out_refund';
  const sign = isCredit ? -1 : 1;
  let problem = '';
  /** @type {OdooLine[]} */
  const lines = [];
  let hasRounding = false;
  for (const l of moveLines) {
    if (l?.display_type === 'rounding') {
      hasRounding = true;
      continue;
    }
    if (l?.display_type !== 'product') continue;
    const net = minor(l.price_subtotal);
    const vat = minor(l.price_total) - net;
    if (net === 0 && vat === 0) continue;
    const name = (str(l.name).split('\n')[0] ?? '').trim() || 'Item';
    const taxIds = /** @type {unknown[]} */ (Array.isArray(l.tax_ids) ? l.tax_ids : []);
    let ratePct = 0;
    if (taxIds.length > 1) {
      problem ||= `Several taxes on "${name}"`;
    } else if (taxIds.length === 1) {
      const t = taxes.get(Number(taxIds[0]));
      if (!t) problem ||= `Tax on "${name}" could not be read`;
      else if (t.type_tax_use !== 'sale' || !['percent', 'division'].includes(String(t.amount_type))) problem ||= `Tax "${str(t.name)}" on "${name}" is not a sales percentage tax`;
      else ratePct = Math.round(num(t.amount) * 100) / 100;
    }
    if (ratePct === 0 && vat !== 0) problem ||= `"${name}" has VAT without a VAT rate`;
    if (ratePct > 0 && Math.abs(vat - Math.round((net * ratePct) / 100)) > 2) problem ||= `VAT on "${name}" does not match ${ratePct}%`;
    const qty = num(l.quantity);
    const disc = num(l.discount);
    const factor = qty * (1 - disc / 100);
    const unit = factor !== 0 ? Math.round(net / factor) / 100 : 0;
    // ReAI order lines take quantities with two decimals and whole-number discounts; otherwise send quantity 1 at the line total.
    const qtyOk = Math.abs(qty * 100 - Math.round(qty * 100)) < 1e-6 && Math.abs(qty) <= 99_999_999.99;
    const exact = factor !== 0 && qtyOk && Number.isInteger(disc) && Math.round(unit * factor * 100) === net && Math.abs(unit) <= 10_000_000;
    lines.push({
      itemName: (exact ? name : `${name} (${qty}${disc ? `, ${disc}% discount` : ''})`).slice(0, 200),
      quantity: exact ? qty : 1,
      unitPrice: sign * (exact ? unit : net / 100),
      discount: exact ? disc : 0,
      netMinor: sign * net,
      vatMinor: sign * vat,
      ratePct,
      noTax: taxIds.length === 0,
    });
  }
  const netMinor = sign * minor(move?.amount_untaxed);
  const vatMinor = sign * minor(move?.amount_tax);
  const totalMinor = sign * minor(move?.amount_total);
  const lineNet = lines.reduce((s, l) => s + l.netMinor, 0);
  let lineVat = lines.reduce((s, l) => s + l.vatMinor, 0);
  let roundingMinor = 0;
  if (hasRounding) {
    roundingMinor = totalMinor - lineNet - lineVat;
    if (Math.abs(roundingMinor) >= 100) problem ||= 'Cash rounding is larger than one currency unit';
  } else {
    if (lineNet !== netMinor) problem ||= 'Lines do not add up to the amount excluding VAT';
    const diff = vatMinor - lineVat;
    if (diff !== 0 && lines.length > 0 && Math.abs(diff) <= lines.length) {
      // Odoo can round VAT per invoice instead of per line; put the difference on the line with the most VAT.
      const target = lines.reduce((a, b) => (Math.abs(b.vatMinor) > Math.abs(a.vatMinor) ? b : a));
      if (target.ratePct > 0) {
        target.vatMinor += diff;
        lineVat += diff;
      }
    }
    if (lineVat !== vatMinor) problem ||= 'Line VAT does not add up to the invoice VAT';
    if (lineNet + lineVat !== totalMinor) problem ||= 'Lines do not add up to the invoice total';
  }
  if (!problem && lines.length === 0) problem = 'No invoice lines';
  const currency = m2oName(move?.currency_id).toUpperCase();
  if (!problem && !/^[A-Z]{3}$/.test(currency)) problem = 'Invoice has no currency';
  const issueDate = day(move?.invoice_date);
  const dueDate = day(move?.invoice_date_due);
  if (!problem && (!issueDate || (!isCredit && !dueDate))) problem = 'Invoice date or due date missing';
  const countryCode = str(partner?.country_code).toUpperCase() || 'NO';
  const orgnr = countryCode === 'NO' ? extractNorwegianOrg(str(partner?.company_registry)) || extractNorwegianOrg(str(partner?.vat)) : '';
  if (!problem && !partner) problem = 'Customer could not be read';
  const number = str(move?.name);
  const paymentReference = str(move?.payment_reference);
  return {
    id: Number(move?.id ?? 0),
    number,
    isCredit,
    issueDate,
    dueDate: isCredit ? '' : dueDate,
    currency,
    netMinor,
    vatMinor,
    totalMinor,
    roundingMinor,
    paymentReference: paymentReference && paymentReference !== number ? paymentReference.slice(0, 100) : '',
    paymentState: str(move?.payment_state),
    customer: {
      name: str(partner?.name) || m2oName(move?.commercial_partner_id) || 'Customer',
      orgnr,
      email: str(partner?.email).split(/[,;\s]+/)[0] ?? '',
      address: str(partner?.street),
      address2: str(partner?.street2),
      zip: str(partner?.zip),
      city: str(partner?.city),
      countryCode: /^[A-Z]{2}$/.test(countryCode) ? countryCode : 'NO',
      isCompany: Boolean(partner?.is_company) || Boolean(orgnr),
    },
    lines,
    problem: number ? problem : problem || 'Invoice has no number',
  };
}

/**
 * Reads posted customer invoices and credit notes with their lines, taxes and customers in four calls.
 * @param {OdooConn} conn
 * @param {unknown[]} domain extra account.move domain terms
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<OdooInvoice[]>}
 */
async function loadInvoices(conn, domain, fetchImpl) {
  const moves = /** @type {any[]} */ (await odooCall(conn, 'account.move', 'search_read', {
    domain: [['move_type', 'in', ['out_invoice', 'out_refund']], ['state', '=', 'posted'], ...domain],
    fields: MOVE_FIELDS,
    order: 'invoice_date asc, id asc',
    limit: MAX_INVOICES + 1,
  }, fetchImpl));
  if (!Array.isArray(moves)) throw new HttpError(502, `${BRAND} returned an unexpected invoice list.`);
  if (moves.length > MAX_INVOICES) throw new HttpError(400, `${BRAND} has more than ${MAX_INVOICES} invoices in this period. Choose a shorter period.`);
  if (moves.length === 0) return [];
  const moveIds = moves.map((m) => Number(m.id));
  const partnerIds = [...new Set(moves.map((m) => m2oId(m.commercial_partner_id)).filter((id) => id > 0))];
  const [lines, partners] = await Promise.all([
    odooCall(conn, 'account.move.line', 'search_read', {
      domain: [['move_id', 'in', moveIds], ['display_type', 'in', ['product', 'rounding']]],
      fields: LINE_FIELDS,
      order: 'move_id asc, sequence asc, id asc',
      limit: MAX_LINES + 1,
    }, fetchImpl),
    partnerIds.length ? odooCall(conn, 'res.partner', 'search_read', { domain: [['id', 'in', partnerIds]], fields: PARTNER_FIELDS, context: { active_test: false } }, fetchImpl) : Promise.resolve([]),
  ]);
  const lineList = /** @type {any[]} */ (Array.isArray(lines) ? lines : []);
  if (lineList.length > MAX_LINES) throw new HttpError(400, `${BRAND} returned more than ${MAX_LINES} invoice lines. Choose a shorter period.`);
  const taxIds = [...new Set(lineList.flatMap((l) => (Array.isArray(l.tax_ids) ? l.tax_ids.map(Number) : [])))];
  const taxList = taxIds.length
    ? /** @type {any[]} */ (await odooCall(conn, 'account.tax', 'search_read', { domain: [['id', 'in', taxIds]], fields: TAX_FIELDS, context: { active_test: false } }, fetchImpl))
    : [];
  const taxes = new Map((Array.isArray(taxList) ? taxList : []).map((t) => [Number(t.id), t]));
  const partnerMap = new Map((Array.isArray(partners) ? partners : []).map((p) => [Number(p.id), p]));
  /** @type {Map<number, any[]>} */
  const byMove = new Map();
  for (const l of lineList) {
    const id = m2oId(l.move_id);
    byMove.set(id, [...(byMove.get(id) ?? []), l]);
  }
  return moves.map((m) => buildInvoice(m, byMove.get(Number(m.id)) ?? [], taxes, partnerMap.get(m2oId(m.commercial_partner_id))));
}

/**
 * Lists posted customer invoices and credit notes dated in a period (invoice_date), at most 200.
 * @param {Record<string, string>} creds `baseUrl`, `database`, `apiKey`, `from`, `to`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<OdooInvoice[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const conn = connection(creds);
  const from = isoDate(creds.from);
  const to = isoDate(creds.to);
  if (from > to) throw new HttpError(400, 'The start date must be on or before the end date.');
  return loadInvoices(conn, [['invoice_date', '>=', from], ['invoice_date', '<=', to]], fetchImpl);
}

/**
 * Reads one posted invoice or credit note again before importing it.
 * @param {OdooConn} conn
 * @param {number} id
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function fetchInvoice(conn, id, fetchImpl = fetch) {
  const [inv] = await loadInvoices(conn, [['id', '=', id]], fetchImpl);
  if (!inv) throw new HttpError(404, `${BRAND} invoice ${id} is not a posted customer invoice or credit note.`);
  return inv;
}

/**
 * Picks the ReAI customer-invoice VAT code for a line.
 * @param {VatCode[]} codes
 * @param {OdooLine} line
 * @param {boolean} foreign
 */
export function lineVatCode(codes, line, foreign) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - line.ratePct) < 0.001);
  /** @param {string[]} prefer @param {string[]} types */
  const pick = (prefer, types) => prefer.map((p) => usable.find((c) => c.code === p)).find(Boolean) ?? types.map((t) => usable.find((c) => c.vatType === t)).find(Boolean);
  const match = line.ratePct > 0
    ? pick(['3', '31', '33'], ['output_vat'])
    : foreign
      ? pick(['52'], ['exempt', 'outside_scope'])
      : line.noTax
        ? pick(['6', '5'], ['outside_scope', 'exempt'])
        : pick(['5', '6'], ['exempt', 'outside_scope']);
  if (!match) throw new HttpError(400, `ReAI has no invoice VAT code for ${line.ratePct}% in this company.`);
  return match.code;
}

/**
 * Finds the ReAI customer by organization number, then email, then exact name, or creates it.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {OdooCustomer} c
 */
async function ensureCustomer(env, auth, c) {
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
      name: c.name.slice(0, 75),
      privateContact: !c.isCompany,
      ...(c.orgnr ? { organizationNumber: c.orgnr } : {}),
      ...(c.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email) ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
      ...(c.address2 ? { addressPart2: c.address2 } : {}),
      ...(c.zip ? { postalCode: c.zip } : {}),
      ...(c.city ? { city: c.city } : {}),
      countryCode: c.countryCode,
    },
  }));
  return { id: created.id, created: true };
}

/** @param {OdooConn} conn */
function sourceInstance(conn) {
  return (conn.database || new URL(conn.origin).hostname).toLowerCase().slice(0, 80);
}

/**
 * Imports one Odoo invoice: creates the ReAI order, then imports it as an invoice with the Odoo number (accounting book).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {OdooConn} conn
 * @param {OdooInvoice} inv
 */
async function importInvoice(env, auth, conn, inv) {
  const instance = sourceInstance(conn);
  const externalReference = `odoo:${instance}:${inv.id}`.slice(0, 100);
  const existing = /** @type {{ items: Array<{ id: number | null, number: string, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (
    await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } })
  );
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { status: 'duplicate', number: String(dup.invoiceNumber ?? dup.number), id: dup.invoiceId, createdCustomer: false };
  if (inv.problem) throw new HttpError(400, `${inv.number}: ${inv.problem}.`);
  const codes = /** @type {VatCode[]} */ (await reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } }));
  const foreign = inv.customer.countryCode !== 'NO';
  const vatCodes = inv.lines.map((l) => lineVatCode(codes, l, foreign));
  /** @type {{ id: number, number: string, lines: Array<{ id: number, netAmount?: number | null, taxAmount?: number | null }> }} */
  let order;
  let createdCustomer = false;
  if (dup?.id) {
    order = /** @type {typeof order} */ (await reaiRequest(env, `/api/orders/${dup.id}`, auth));
  } else {
    const customer = await ensureCustomer(env, auth, inv.customer);
    createdCustomer = customer.created;
    const dueDays = inv.isCredit ? 0 : Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000));
    order = /** @type {typeof order} */ (await reaiRequest(env, '/api/orders', {
      ...auth,
      method: 'POST',
      body: {
        customerId: customer.id,
        currencyCode: inv.currency,
        daysUntilDue: dueDays,
        issueDate: inv.issueDate,
        orderDate: inv.issueDate,
        externalReference,
        comment: `${BRAND} ${inv.number}`.slice(0, 500),
        orderLines: inv.lines.map((l, i) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, ...(l.discount ? { discount: l.discount } : {}), vatCode: vatCodes[i] })),
      },
    }));
  }
  const orderLines = Array.isArray(order.lines) ? order.lines : [];
  if (orderLines.length !== inv.lines.length) throw new HttpError(409, `ReAI order ${order.number} does not have the same lines as ${BRAND} ${inv.number}. Delete the order in ReAI and import again.`);
  // Keep Odoo's exact line amounts where ReAI's own calculation differs by rounding.
  const overrides = orderLines
    .map((ol, i) => ({ ol, l: /** @type {OdooLine} */ (inv.lines[i]) }))
    .filter(({ ol, l }) => minor(ol.netAmount) !== l.netMinor || minor(ol.taxAmount) !== l.vatMinor)
    .map(({ ol, l }) => ({ orderLineId: ol.id, netAmount: l.netMinor / 100, taxAmount: l.vatMinor / 100 }));
  const invoice = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: 'odoo',
      sourceInstance: instance,
      externalId: String(inv.id),
      number: inv.number,
      issueDate: inv.issueDate,
      ...(inv.isCredit ? {} : { dueDate: inv.dueDate }),
      accounting: 'book',
      orderId: order.id,
      ...(overrides.length ? { lines: overrides } : {}),
      ...(inv.roundingMinor ? { payableRoundingAmount: inv.roundingMinor / 100 } : {}),
      ...(inv.paymentReference ? { paymentReference: inv.paymentReference } : {}),
    },
  }));
  return { status: 'imported', number: invoice.number, id: invoice.id, webUrl: invoice.webUrl, createdCustomer };
}

/** @returns {OdooInvoice[]} */
function sampleInvoices() {
  const taxes = new Map([[1, { id: 1, name: '25%', amount: 25, amount_type: 'percent', type_tax_use: 'sale' }], [2, { id: 2, name: '15%', amount: 15, amount_type: 'percent', type_tax_use: 'sale' }]]);
  const partner = { id: 7, name: 'Fjord Interiør AS', vat: 'NO923609016MVA', company_registry: false, email: 'post+odoo@aiak.no', street: 'Storgata 1', street2: false, zip: '0155', city: 'Oslo', country_code: 'NO', is_company: true };
  return [
    buildInvoice(
      { id: 41, name: 'INV/2026/00041', move_type: 'out_invoice', invoice_date: '2026-10-03', invoice_date_due: '2026-10-17', commercial_partner_id: [7, 'Fjord Interiør AS'], currency_id: [33, 'NOK'], amount_untaxed: 12400, amount_tax: 3100, amount_total: 15500, payment_reference: 'INV/2026/00041', payment_state: 'paid' },
      [
        { move_id: [41, 'INV/2026/00041'], display_type: 'product', name: '[DESK] Skrivebord eik', quantity: 2, discount: 0, price_subtotal: 9800, price_total: 12250, tax_ids: [1] },
        { move_id: [41, 'INV/2026/00041'], display_type: 'product', name: 'Montering', quantity: 2, discount: 0, price_subtotal: 2600, price_total: 3250, tax_ids: [1] },
      ],
      taxes,
      partner,
    ),
    buildInvoice(
      { id: 44, name: 'RINV/2026/00003', move_type: 'out_refund', invoice_date: '2026-10-09', invoice_date_due: '2026-10-09', commercial_partner_id: [7, 'Fjord Interiør AS'], currency_id: [33, 'NOK'], amount_untaxed: 1300, amount_tax: 325, amount_total: 1625, payment_reference: false, payment_state: 'not_paid' },
      [{ move_id: [44, 'RINV/2026/00003'], display_type: 'product', name: 'Montering', quantity: 1, discount: 0, price_subtotal: 1300, price_total: 1625, tax_ids: [1] }],
      taxes,
      partner,
    ),
    buildInvoice(
      { id: 47, name: 'INV/2026/00047', move_type: 'out_invoice', invoice_date: '2026-10-12', invoice_date_due: '2026-10-26', commercial_partner_id: [9, 'Kari Nordmann'], currency_id: [33, 'NOK'], amount_untaxed: 800, amount_tax: 120, amount_total: 920, payment_reference: false, payment_state: 'not_paid' },
      [{ move_id: [47, 'INV/2026/00047'], display_type: 'product', name: 'Lunsj', quantity: 1, discount: 0, price_subtotal: 800, price_total: 920, tax_ids: [1, 2] }],
      taxes,
      { id: 9, name: 'Kari Nordmann', vat: false, company_registry: false, email: false, street: false, street2: false, zip: false, city: false, country_code: 'NO', is_company: false },
    ),
  ];
}

/** @param {{ invoices: OdooInvoice[], creds: Record<string, string>, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  const currencies = [...new Set(ready.map((i) => i.currency))];
  const total = ready.reduce((s, i) => s + i.totalMinor, 0);
  return reaiCard({
    eyebrow: 'ODOO INVOICING → REAI',
    title: `${state.invoices.length} posted invoices and credit notes`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Invoices', value: String(ready.filter((i) => !i.isCredit).length), detail: 'Imported with the Odoo number' })}
        ${reaiMetric({ label: 'Credit notes', value: String(ready.filter((i) => i.isCredit).length), detail: 'Imported as negative invoices' })}
        ${reaiMetric({ label: 'Total incl. VAT', value: currencies.length === 1 ? `${formatMinor(total)} ${currencies[0]}` : currencies.length ? 'Several currencies' : '0,00', detail: `${state.invoices.length - ready.length} left in Odoo` })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th class="num">Total</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i) => html`<tr id="${SLUG}-row-${i.id}">
          <td class="mono">${i.issueDate}</td>
          <td class="mono">${i.number}<div class="muted-note">${i.isCredit ? 'Credit note' : 'Invoice'}${i.paymentState ? ` · ${i.paymentState.replace(/_/g, ' ')}` : ''}</div></td>
          <td>${i.customer.name}${i.customer.orgnr ? html`<div class="muted-note">${i.customer.orgnr}</div>` : ''}</td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currency}</td><td class="num">${formatMinor(i.vatMinor)}</td><td class="num">${formatMinor(i.totalMinor)}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${i.id}" hx-swap="outerHTML">
                  <input type="hidden" name="moveId" value="${i.id}">
                  <input type="hidden" name="baseUrl" value="${state.creds.baseUrl ?? ''}">
                  <input type="hidden" name="database" value="${state.creds.database ?? ''}">
                  <input type="hidden" name="apiKey" value="${state.creds.apiKey ?? ''}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice is read again from Odoo and imported into ReAI with its Odoo number, dates, lines excluding VAT, VAT rate and currency, and booked by ReAI. The customer is matched by organization number, email or name, or created. Credit notes are imported as negative invoices; apply them to the original invoice in ReAI. Payments are not imported.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample Odoo invoices loaded. Connect to ReAI and fetch with your Odoo address and API key above.' }) : ''}
    `,
  });
}

/**
 * Handles /app/odoo/* routes.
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
      <section class="app-intro"><p class="eyebrow">ERP · INVOICING</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE ODOO JSON-2 API',
          title: 'Fetch posted invoices',
          body: html`<p class="muted-note">Needs Odoo 19 or later; on Odoo Online the external API is part of the Custom plan. In Odoo click your avatar, My Preferences, Security, Add API Key. The key is used only for these requests and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="od-url">Odoo address</label><input id="od-url" name="baseUrl" type="url" required placeholder="https://mycompany.odoo.com"></div>
                <div class="field"><label for="od-db">Database (optional)</label><input id="od-db" name="database" type="text" autocomplete="off" placeholder="mycompany"></div>
                <div class="field"><label for="od-key">API key</label><input id="od-key" name="apiKey" type="password" autocomplete="off" required></div>
                <div class="field"><label for="od-from">Invoice date from</label><input id="od-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="od-to">Invoice date to</label><input id="od-to" name="to" type="date" value="${today}" required></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from Odoo</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: sampleInvoices(), creds: {}, isSample: true }));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const creds = {};
    for (const [k, v] of form.entries()) creds[k] = String(v);
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const invoices = await fetchApi(creds);
      if (invoices.length === 0) throw new HttpError(400, `${BRAND} has no posted customer invoices or credit notes in this period.`);
      return htmlResponse(renderPreview({ invoices, creds: { baseUrl: creds.baseUrl ?? '', database: creds.database ?? '', apiKey: creds.apiKey ?? '' }, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const id = Number(creds.moveId ?? '0');
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Fetch the invoices from Odoo again.');
      const conn = connection(creds);
      const inv = await fetchInvoice(conn, id);
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const result = await importInvoice(env, auth, conn, inv);
      const href = ('webUrl' in result && result.webUrl) || `${reaiOrigin(env)}/invoice/${result.id}?tenantId=${session.tenantId}`;
      return htmlResponse(html`<tr id="${SLUG}-row-${id}"><td colspan="7">${result.status === 'duplicate'
        ? reaiBadge({ text: `Already in ReAI as invoice ${result.number}`, tone: 'warn' })
        : reaiBadge({ text: `Imported ${inv.number}`, tone: 'success' })} <a href="${href}" target="_blank" rel="noopener">Invoice ${result.number} ↗</a>${result.createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
