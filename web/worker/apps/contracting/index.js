// @ts-check
import { fetchJson, num } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { currentMonthIso, formatMinor, monthBounds } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, vatPercent: number, netMinor: number, vatMinor: number }} CwLine
 * @typedef {{ name: string, orgnr: string, email: string, address: string, address2: string, zip: string, city: string, countryCode: string }} CwCustomer
 * @typedef {{ id: number, number: string, issueDate: string, dueDate: string, customer: CwCustomer, project: string, reference: string, netMinor: number, grossMinor: number, transferred: boolean, lines: CwLine[], problem: string }} CwInvoice
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'contracting';
const BRAND = 'Contracting Works';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'Contracting Works Invoices to ReAI';
const LEAD = 'Fetch the invoices Contracting Works issued in one month and import each into ReAI with its invoice number, lines, VAT and customer.';
const AUTH_URL = 'https://connect.devinco.com/Token/GenerateAccessTokenAsJson';
const GRAPHQL_HOST = 'https://contracting-prod-clientapi-graphql.contracting.works';
const PAGE = 200;
const MAX_PAGES = 5;

const CUSTOMER_FIELDS = 'name name2 organizationNumber email private countryId customerNumber invoice_Address { address1 address2 postalNumber postalPlace countryId } default_Address { address1 address2 postalNumber postalPlace countryId }';
const INVOICE_FIELDS = `invoiceId invoiceNumber invoicedUTC dueDate isCreditNote vATFree netAmount grossAmount transferredUTC customerReference externalReference
  project { code name }
  customer { ${CUSTOMER_FIELDS} }
  debtorCustomer { ${CUSTOMER_FIELDS} }
  invoiceLines(filter: "sys_Deactivated = false", orderBy: { path: "sortOrder" }) { items { invoiceLineText enum_InvoiceLineTypeId enum_InvoiceLineType { textId } quantityInvoice salesPriceInvoice calc_InvoiceAmount vATFree vATRate { ratePercent } } }`;

/** @param {unknown} v */
const minor = (v) => Math.round(num(v) * 100);

/** @param {unknown} iso @returns {string} Oslo calendar day of a UTC timestamp, or ''. */
function osloDay(iso) {
  const s = String(iso ?? '').trim();
  if (!s) return '';
  const d = new Date(/[zZ]|[+-][0-9]{2}:?[0-9]{2}$/.test(s) || s.length <= 10 ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
}

/** @param {string} isoDay @param {number} days */
function shiftDays(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Exchanges the integration user credentials for a Devinco.Connect bearer token.
 * Docs: https://github.com/ContractingWorks/ClientAPI/blob/main/Doc/Devinco.Connect.md and
 * Examples/ReadAndWrite (POST /Token/GenerateAccessTokenAsJson { subjectId, apiKey, clientId: 1, tenantId } → { accessToken }).
 * @param {{ clientId: string, subjectId: string, apiKey: string }} creds
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function accessToken(creds, fetchImpl) {
  const res = await fetchJson(
    AUTH_URL,
    { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ subjectId: creds.subjectId, apiKey: creds.apiKey, clientId: 1, tenantId: creds.clientId }) },
    BRAND,
    fetchImpl,
  );
  const token = typeof res?.accessToken === 'string' ? res.accessToken : '';
  if (!token) throw new HttpError(400, 'Devinco.Connect did not return an access token.');
  return token;
}

/**
 * Runs one read query against the client's GraphQL endpoint. GraphQL errors come back as HTTP 200 with `errors`.
 * @param {string} clientId @param {string} token @param {string} query @param {Record<string, unknown>} variables
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function graphql(clientId, token, query, variables, fetchImpl) {
  const res = await fetchJson(
    `${GRAPHQL_HOST}/client/${encodeURIComponent(clientId)}/graphql`,
    { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query, variables }) },
    BRAND,
    fetchImpl,
  );
  if (Array.isArray(res?.errors) && res.errors.length > 0) {
    throw new HttpError(400, `${BRAND} GraphQL error: ${String(res.errors[0]?.message ?? 'unknown').slice(0, 300)}`);
  }
  return res?.data ?? {};
}

/** @param {any} c @returns {CwCustomer} */
function mapCustomer(c) {
  const a = c?.invoice_Address ?? c?.default_Address ?? {};
  const name = [c?.name, c?.name2].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');
  return {
    name: name || `Customer ${c?.customerNumber ?? ''}`.trim(),
    orgnr: c?.private ? '' : extractNorwegianOrg(String(c?.organizationNumber ?? '')),
    email: String(c?.email ?? '').trim(),
    address: String(a?.address1 ?? '').trim(),
    address2: String(a?.address2 ?? '').trim(),
    zip: String(a?.postalNumber ?? '').trim(),
    city: String(a?.postalPlace ?? '').trim(),
    countryCode: String(a?.countryId ?? c?.countryId ?? 'NO').trim().toUpperCase() || 'NO',
  };
}

/**
 * Maps one GraphQL Invoice (with invoiceLines) to an importable invoice, or explains why it stays in Contracting Works.
 * Line types (InvoiceLineTypeEnum): Normal, Text, Sum, Func, Hidden. Text and Sum lines carry no invoiced amount.
 * @param {any} inv
 * @returns {CwInvoice}
 */
export function mapInvoice(inv) {
  const billed = inv?.debtorCustomer ?? inv?.customer ?? {};
  const issueDate = osloDay(inv?.invoicedUTC);
  const netMinor = minor(inv?.netAmount);
  const grossMinor = minor(inv?.grossAmount);
  /** @type {CwLine[]} */
  const lines = [];
  for (const l of /** @type {any[]} */ (Array.isArray(inv?.invoiceLines?.items) ? inv.invoiceLines.items : [])) {
    const type = String(l?.enum_InvoiceLineType?.textId ?? l?.enum_InvoiceLineTypeId ?? '');
    if (/text|sum/i.test(type)) continue;
    const net = minor(l?.calc_InvoiceAmount ?? num(l?.quantityInvoice) * num(l?.salesPriceInvoice));
    if (net === 0) continue;
    const rate = inv?.vATFree || l?.vATFree ? 0 : num(l?.vATRate?.ratePercent);
    const qty = num(l?.quantityInvoice);
    const unit = Math.round(num(l?.salesPriceInvoice) * 100) / 100;
    const exact = qty !== 0 && Math.abs(qty * 100 - Math.round(qty * 100)) < 1e-6 && Math.round(unit * qty * 100) === net;
    const name = String(l?.invoiceLineText ?? '').trim() || 'Line';
    lines.push({
      itemName: (exact ? name : `${name} (${qty})`).slice(0, 200),
      quantity: exact ? qty : 1,
      unitPrice: exact ? unit : net / 100,
      vatPercent: rate,
      netMinor: net,
      vatMinor: Math.round((net * rate) / 100),
    });
  }
  const lineNet = lines.reduce((s, l) => s + l.netMinor, 0);
  const lineVat = lines.reduce((s, l) => s + l.vatMinor, 0);
  let problem = '';
  if (inv?.invoiceNumber === null || inv?.invoiceNumber === undefined) problem = 'Not invoiced yet';
  else if (!issueDate) problem = 'No invoice date';
  else if (inv?.isCreditNote) problem = 'Credit note';
  else if (lines.length === 0) problem = 'No invoice lines';
  else if (Math.abs(lineNet - netMinor) > lines.length) problem = 'Lines do not add up to the invoice net amount';
  else if (Math.abs(lineNet + lineVat - grossMinor) > lines.length) problem = 'VAT does not match the invoice total';
  const project = inv?.project ? [inv.project.code, inv.project.name].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ') : '';
  return {
    id: Number(inv?.invoiceId ?? 0),
    number: String(inv?.invoiceNumber ?? ''),
    issueDate,
    dueDate: /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(String(inv?.dueDate ?? '')) ? String(inv.dueDate).slice(0, 10) : '',
    customer: mapCustomer(billed),
    project,
    reference: String(inv?.customerReference ?? '').trim(),
    netMinor,
    grossMinor,
    transferred: Boolean(inv?.transferredUTC),
    lines,
    problem,
  };
}

/** @param {Record<string, string>} creds */
function readCreds(creds) {
  const clientId = (creds.clientId ?? '').trim();
  const subjectId = (creds.subjectId ?? '').trim();
  const apiKey = (creds.apiKey ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(clientId)) throw new HttpError(400, 'Enter the Contracting Works client ID (the name in your Contracting Works address, for example 001-firma).');
  if (!subjectId || !apiKey) throw new HttpError(400, 'Enter the subject ID and API key of the integration user.');
  return { clientId, subjectId, apiKey };
}

/**
 * Lists invoices issued (invoicedUTC, Oslo day) in one month, with lines, through the GraphQL read API.
 * Docs: https://github.com/ContractingWorks/ClientAPI/blob/main/Doc/ClientApi.GraphQL.md (filter, take/skip, orderBy, items)
 * and Examples/ReadAndWrite/schema.graphql (Invoice, InvoiceLine, Customer, Address, VATRate).
 * @param {Record<string, string>} creds `clientId`, `subjectId`, `apiKey`, `month` (YYYY-MM)
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ token: string, clientId: string, invoices: CwInvoice[] }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const c = readCreds(creds);
  const bounds = monthBounds((creds.month ?? '').trim());
  const token = await accessToken(c, fetchImpl);
  // invoicedUTC is UTC; widen by a day and keep the Oslo calendar month locally.
  const filter = `sys_Deactivated = false & invoiceNumber != null & invoicedUTC >= '${shiftDays(bounds.start, -1)}' & invoicedUTC < '${shiftDays(bounds.end, 1)}'`;
  const query = `query($take: Int, $skip: Int, $filter: String) { invoices(take: $take, skip: $skip, filter: $filter, orderBy: [{ path: "invoiceNumber" }]) { items { ${INVOICE_FIELDS} } } }`;
  /** @type {CwInvoice[]} */
  const invoices = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await graphql(c.clientId, token, query, { take: PAGE, skip: page * PAGE, filter }, fetchImpl);
    const items = /** @type {any[]} */ (Array.isArray(data?.invoices?.items) ? data.invoices.items : []);
    for (const inv of items) {
      const mapped = mapInvoice(inv);
      if (mapped.id > 0 && mapped.issueDate >= bounds.start && mapped.issueDate <= bounds.lastDay) invoices.push(mapped);
    }
    if (items.length < PAGE) return { token, clientId: c.clientId, invoices };
  }
  throw new HttpError(400, `${BRAND} returned more than ${PAGE * MAX_PAGES} invoices around ${bounds.month}. Contact support for a bulk migration.`);
}

/**
 * Reads one invoice by id.
 * @param {string} clientId @param {string} token @param {number} id
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function fetchInvoice(clientId, token, id, fetchImpl = fetch) {
  const query = `query($filter: String) { invoices(take: 1, filter: $filter) { items { ${INVOICE_FIELDS} } } }`;
  const data = await graphql(clientId, token, query, { filter: `invoiceId = ${id}` }, fetchImpl);
  const inv = Array.isArray(data?.invoices?.items) ? data.invoices.items[0] : undefined;
  if (!inv) throw new HttpError(404, `${BRAND} invoice ${id} was not found.`);
  return mapInvoice(inv);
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
 * @param {CwCustomer} c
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
      name: c.name.slice(0, 200),
      privateContact: !c.orgnr,
      ...(c.orgnr ? { organizationNumber: c.orgnr } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
      ...(c.address2 ? { addressPart2: c.address2 } : {}),
      ...(c.zip ? { postalCode: c.zip } : {}),
      ...(c.city ? { city: c.city } : {}),
      countryCode: /^[A-Z]{2}$/.test(c.countryCode) ? c.countryCode : 'NO',
    },
  }));
  return { id: created.id, created: true };
}

/** @type {CwInvoice[]} */
const SAMPLE = [
  mapInvoice({
    invoiceId: 5012, invoiceNumber: 10231, invoicedUTC: '2026-10-07T09:12:00Z', dueDate: '2026-10-21', isCreditNote: false, vATFree: false, netAmount: 18450, grossAmount: 23062.5, transferredUTC: null, customerReference: 'Ola Hansen',
    project: { code: 'P-118', name: 'Bad Storgata 4' },
    customer: { name: 'Bygg og Bolig AS', organizationNumber: '923609016', email: 'post+cw@aiak.no', private: false, invoice_Address: { address1: 'Storgata 4', postalNumber: '0155', postalPlace: 'Oslo', countryId: 'NO' } },
    invoiceLines: { items: [
      { invoiceLineText: 'Arbeid rørlegger', enum_InvoiceLineType: { textId: 'Normal' }, quantityInvoice: 14.5, salesPriceInvoice: 900, calc_InvoiceAmount: 13050, vATRate: { ratePercent: 25 } },
      { invoiceLineText: 'Materiell bad', enum_InvoiceLineType: { textId: 'Normal' }, quantityInvoice: 1, salesPriceInvoice: 5400, calc_InvoiceAmount: 5400, vATRate: { ratePercent: 25 } },
      { invoiceLineText: 'Sum', enum_InvoiceLineType: { textId: 'Sum' }, calc_InvoiceAmount: 18450 },
    ] },
  }),
  mapInvoice({
    invoiceId: 5013, invoiceNumber: 10232, invoicedUTC: '2026-10-09T13:40:00Z', dueDate: '2026-10-23', isCreditNote: true, netAmount: -1200, grossAmount: -1500,
    customer: { name: 'Kari Nordmann', private: true, email: 'post+kari@aiak.no' },
    invoiceLines: { items: [{ invoiceLineText: 'Kreditering kjøring', enum_InvoiceLineType: { textId: 'Normal' }, quantityInvoice: -1, salesPriceInvoice: 1200, calc_InvoiceAmount: -1200, vATRate: { ratePercent: 25 } }] },
  }),
];

/** @param {{ invoices: CwInvoice[], token: string, clientId: string, month: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.invoices.filter((i) => !i.problem);
  const net = ready.reduce((s, i) => s + i.netMinor, 0);
  const gross = ready.reduce((s, i) => s + i.grossMinor, 0);
  return reaiCard({
    eyebrow: 'CONTRACTING WORKS → REAI INVOICES',
    title: `${BRAND} · ${state.month}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: 'Issued invoices with lines' })}
        ${reaiMetric({ label: 'Excl. VAT', value: `${formatMinor(net)} NOK` })}
        ${reaiMetric({ label: 'Incl. VAT', value: `${formatMinor(gross)} NOK`, detail: `${state.invoices.length - ready.length} left in ${BRAND}` })}
      </div>
      ${state.invoices.length === 0
        ? reaiCallout({ tone: 'info', body: `No ${BRAND} invoices were issued in ${state.month}.` })
        : html`<div class="table-wrap"><table class="data-table">
          <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th>Project</th><th class="num">Excl. VAT</th><th class="num">Incl. VAT</th><th>Action</th></tr></thead>
          <tbody>${state.invoices.map((i) => html`<tr id="${SLUG}-row-${i.id}">
            <td class="mono">${i.issueDate}</td><td class="mono">${i.number}</td><td>${i.customer.name}</td><td>${i.project}</td>
            <td class="num">${formatMinor(i.netMinor)}</td><td class="num">${formatMinor(i.grossMinor)}</td>
            <td>${i.problem
              ? reaiBadge({ text: i.problem, tone: 'warn' })
              : state.isSample
                ? html`<span class="muted-note">Demo only</span>`
                : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${i.id}" hx-swap="outerHTML">
                    <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="clientId" value="${state.clientId}"><input type="hidden" name="token" value="${state.token}">
                    <button type="submit" class="button primary">Import invoice</button>
                  </form>${i.transferred ? html`<div class="muted-note">Already sent to another accounting system</div>` : ''}`}</td>
          </tr>`)}</tbody>
        </table></div>`}
      <p class="muted-note">Each invoice becomes a ReAI order with one line per invoiced Contracting Works line, imported with the Contracting Works invoice number and booked by ReAI. Text and sum lines are left out. Credit notes stay in ${BRAND}; record them in ReAI.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample Contracting Works invoices loaded. Connect to ReAI and fetch with your integration user above.' }) : ''}
    `,
  });
}

/**
 * Handles /app/contracting/* routes.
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
      <section class="app-intro"><p class="eyebrow">TRADES & CONSTRUCTION</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE CONTRACTING WORKS CLIENT API',
          title: 'Fetch issued invoices',
          body: html`<p class="muted-note">Ask the Contracting Works integration team for an integration user for your client. You get the client ID, a subject ID and an API key. They are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="cw-client">Client ID</label><input id="cw-client" name="clientId" type="text" required placeholder="001-firma"></div>
                <div class="field"><label for="cw-subject">Subject ID</label><input id="cw-subject" name="subjectId" type="text" autocomplete="off" required></div>
                <div class="field"><label for="cw-key">API key</label><input id="cw-key" name="apiKey" type="password" autocomplete="off" required></div>
                <div class="field"><label for="cw-month">Invoice month</label><input id="cw-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${currentMonthIso()}" required placeholder="YYYY-MM"></div>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, token: '', clientId: '', month: '2026-10', isSample: true }));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      const result = await fetchApi(creds);
      return htmlResponse(renderPreview({ ...result, month: monthBounds(creds.month ?? '').month, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (company && company.currencyCode !== 'NOK') throw new HttpError(400, `${BRAND} invoices are in NOK, but this ReAI company uses ${company.currencyCode}.`);
      const id = Number(form.get('invoiceId') ?? '0');
      const clientId = String(form.get('clientId') ?? '').trim();
      const token = String(form.get('token') ?? '').trim();
      if (!Number.isInteger(id) || id <= 0 || !token || !/^[A-Za-z0-9_-]{1,100}$/.test(clientId)) throw new HttpError(400, `Fetch the invoices from ${BRAND} again.`);
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const externalReference = `contracting-invoice-${clientId}-${id}`.slice(0, 100);
      const [inv, existing] = await Promise.all([
        fetchInvoice(clientId, token, id),
        /** @type {Promise<{ items: Array<{ id: number | null, number: string, invoiceId?: number | null, invoiceNumber?: string | null }> }>} */ (reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } })),
      ]);
      const dup = existing.items[0];
      if (dup?.id && dup.invoiceId) {
        return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: `Already in ReAI as invoice ${dup.invoiceNumber ?? dup.number}`, tone: 'warn' })}</td></tr>`);
      }
      if (inv.problem) throw new HttpError(400, `${BRAND} invoice ${inv.number || inv.id}: ${inv.problem}.`);
      const dueDays = inv.dueDate ? Math.max(0, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000)) : 14;
      /** @type {{ id: number, number: string }} */
      let order;
      let createdCustomer = false;
      if (dup?.id) {
        order = { id: dup.id, number: dup.number };
      } else {
        const codes = /** @type {VatCode[]} */ (await reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } }));
        const orderLines = inv.lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: lineVatCode(codes, l.vatPercent) }));
        const customer = await ensureCustomer(env, auth, inv.customer);
        createdCustomer = customer.created;
        order = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/orders', {
          ...auth,
          method: 'POST',
          body: {
            customerId: customer.id,
            currencyCode: 'NOK',
            daysUntilDue: dueDays,
            issueDate: inv.issueDate,
            orderDate: inv.issueDate,
            externalReference,
            ...(inv.reference ? { buyerReference: inv.reference.slice(0, 200) } : {}),
            ...(inv.project ? { comment: inv.project.slice(0, 500) } : {}),
            orderLines,
          },
        }));
      }
      const invoice = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
        ...auth,
        method: 'POST',
        body: {
          source: 'contracting-works',
          sourceInstance: clientId,
          externalId: String(inv.id),
          number: inv.number,
          issueDate: inv.issueDate,
          dueDate: shiftDays(inv.issueDate, dueDays),
          accounting: 'book',
          orderId: order.id,
        },
      }));
      const href = invoice.webUrl ?? `${reaiOrigin(env)}/invoice/${invoice.id}?tenantId=${session.tenantId}`;
      return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: `Imported ${inv.number}`, tone: 'success' })} <a href="${href}" target="_blank" rel="noopener">Invoice ${invoice.number} ↗</a>${createdCustomer ? ' · new customer' : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
