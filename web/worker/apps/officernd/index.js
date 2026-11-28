// @ts-check
import { assertPublicHttpsUrl, fetchJson, isoDate } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ itemName: string, quantity: number, unitPrice: number, netMinor: number, vatMinor: number, ratePct: number, accountRef: string }} InvoiceLine
 * @typedef {{ name: string, orgnr: string, email: string, address: string, zip: string, city: string, countryCode: string, isPrivate: boolean }} InvoiceCustomer
 * @typedef {{ id: string, number: string, credit: boolean, issueDate: string, dueDate: string, currency: string, companyId: string, memberId: string, netMinor: number, vatMinor: number, lines: InvoiceLine[], problem: string }} Invoice
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 * @typedef {{ token: string, org: string }} Conn
 */

const SLUG = 'officernd';
const BRAND = 'OfficeRnD';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'OfficeRnD Invoices to ReAI';
const LEAD = 'Fetch OfficeRnD Flex invoices and credit notes for a period and import each one into ReAI with its original number, lines, VAT and PDF, booked to the customer ledger.';
const API = 'https://app.officernd.com/api/v2/organizations';
const TOKEN_URL = 'https://identity.officernd.com/oauth/token';
const SCOPES = 'flex.billing.payments.read flex.billing.payments.documents.read flex.billing.revenueAccounts.read flex.community.companies.read flex.community.members.read';
const LIMIT = 50;
const MAX_PAGES = 20;
const DEFAULT_SALES = /** @type {Record<string, string>} */ ({ 25: '3000', 15: '3010', 12: '3020', 0: '3100' });
const STANDARD_RATES = [25, 15, 12, 0];
const COUNTRIES = /** @type {Record<string, string>} */ ({ norway: 'NO', norge: 'NO', noreg: 'NO', sweden: 'SE', sverige: 'SE', denmark: 'DK', danmark: 'DK', finland: 'FI', germany: 'DE', 'united kingdom': 'GB' });

/** @type {Invoice[]} */
const SAMPLE = [
  { id: '6780f1ba1a2b3c4d5e6f7a8b', number: 'INV-0101', credit: false, issueDate: '2026-11-01', dueDate: '2026-11-15', currency: 'NOK', companyId: '', memberId: '', netMinor: 1450000, vatMinor: 25000, lines: [{ itemName: 'Kontor 3, november', quantity: 1, unitPrice: 13500, netMinor: 1350000, vatMinor: 0, ratePct: 0, accountRef: '' }, { itemName: 'Møterom', quantity: 2, unitPrice: 500, netMinor: 100000, vatMinor: 25000, ratePct: 25, accountRef: '' }], problem: '' },
  { id: '6780f1ba1a2b3c4d5e6f7a8c', number: 'CN-0007', credit: true, issueDate: '2026-11-04', dueDate: '', currency: 'NOK', companyId: '', memberId: '', netMinor: -50000, vatMinor: -12500, lines: [{ itemName: 'Kreditt møterom', quantity: -1, unitPrice: 500, netMinor: -50000, vatMinor: -12500, ratePct: 25, accountRef: '' }], problem: '' },
];

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');

/** @param {string} token */
function headers(token) {
  return { authorization: `Bearer ${token}`, accept: 'application/json' };
}

/** @param {string} raw */
function orgSlug(raw) {
  const slug = raw.trim().replace(/^https?:\/\/[^/]+\//, '').split(/[/?#]/)[0] ?? '';
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(slug)) throw new HttpError(400, 'Enter your OfficeRnD organisation slug, the name after app.officernd.com/ in the admin address.');
  return slug;
}

/**
 * OAuth 2.0 client credentials token for an application created under Settings → Data & Extensibility → Developer Tools.
 * Docs: https://developer.officernd.com/docs/authentication (POST https://identity.officernd.com/oauth/token, form encoded).
 * @param {string} clientId
 * @param {string} clientSecret
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function login(clientId, clientSecret, fetchImpl) {
  if (!clientId || !clientSecret) throw new HttpError(400, 'Enter the client ID and client secret of your OfficeRnD application.');
  const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope: SCOPES });
  const res = await fetchJson(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() }, BRAND, fetchImpl);
  const token = typeof res?.access_token === 'string' ? res.access_token : '';
  if (!token) throw new HttpError(400, 'OfficeRnD did not return an access token. Check the client ID, secret and the read permissions of the application.');
  return token;
}

/**
 * Maps a PaymentResultDto (documentType invoice or creditNote) to an import candidate.
 * Line net is `total` less `taxAmount` (total includes tax and discount); the lines must add up to `amount`.
 * @param {any} p
 * @returns {Invoice}
 */
export function mapInvoice(p) {
  const type = String(p?.documentType ?? 'invoice');
  const credit = type === 'creditNote';
  const amount = minor(p?.amount ?? p?.total);
  const sign = credit && amount > 0 ? -1 : 1;
  /** @type {InvoiceLine[]} */ const lines = [];
  let problem = '';
  for (const l of /** @type {any[]} */ (Array.isArray(p?.lines) ? p.lines : [])) {
    const vat = sign * minor(l?.taxAmount);
    const net = sign * minor(l?.total) - vat;
    if (net === 0 && vat === 0) continue;
    const ratePct = Math.round(Number(l?.taxPercent ?? 0) * 100) / 100;
    if (!STANDARD_RATES.includes(ratePct)) problem ||= `Tax rate ${ratePct} % is not a Norwegian rate`;
    const qty = sign * (Number(l?.quantity ?? 1) || 1);
    const unit = Math.round(net / qty) / 100;
    const exact = Number.isInteger(qty * 100) && Math.round(unit * qty * 100) === net;
    const period = day(l?.startDate) && day(l?.endDate) ? ` (${day(l.startDate)} to ${day(l.endDate)})` : '';
    lines.push({
      itemName: `${String(l?.description || 'Invoice line').trim()}${period}`.slice(0, 255),
      quantity: exact ? qty : sign,
      unitPrice: exact ? unit : Math.abs(net) / 100,
      netMinor: net,
      vatMinor: vat,
      ratePct,
      accountRef: String(l?.account ?? ''),
    });
  }
  const netMinor = lines.reduce((s, l) => s + l.netMinor, 0);
  const vatMinor = lines.reduce((s, l) => s + l.vatMinor, 0);
  const status = String(p?.status ?? '');
  if (status === 'draft' || status === 'voided') problem = status === 'draft' ? 'Draft' : 'Voided';
  else if (!p?.number) problem = 'No document number';
  else if (lines.length === 0) problem ||= 'No invoice lines';
  else if (Math.abs(netMinor + vatMinor - sign * amount) > 1) problem ||= 'Lines do not add up to the invoice total';
  else if (!/^[A-Z]{3}$/.test(String(p?.currency ?? '').toUpperCase())) problem ||= 'Invoice has no currency';
  return {
    id: String(p?._id ?? ''),
    number: String(p?.number ?? '').trim(),
    credit,
    issueDate: day(p?.date),
    dueDate: day(p?.dueDate),
    currency: String(p?.currency ?? '').toUpperCase(),
    companyId: String(p?.company ?? ''),
    memberId: String(p?.member ?? ''),
    netMinor,
    vatMinor,
    lines,
    problem,
  };
}

/**
 * Lists invoices and credit notes issued in the period.
 * Docs: https://developer.officernd.com/reference/paymentscontroller_getitems_apiv2 (documentType, date[$gte]/date[$lt],
 * $limit, $cursorNext) and https://developer.officernd.com/docs/building-queries (cursor paging, at most 50 per page).
 * @param {Record<string, string>} creds `clientId`, `clientSecret`, `org`, `from`, `to`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ conn: Conn, invoices: Invoice[] }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const org = orgSlug(creds.org ?? '');
  const from = isoDate(creds.from);
  const to = isoDate(creds.to);
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  const token = await login((creds.clientId ?? '').trim(), (creds.clientSecret ?? '').trim(), fetchImpl);
  const next = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  /** @type {Invoice[]} */ const invoices = [];
  let pages = 0;
  for (const documentType of ['invoice', 'creditNote']) {
    let cursor = '';
    do {
      if (++pages > MAX_PAGES) throw new HttpError(400, `OfficeRnD has more than ${MAX_PAGES * LIMIT} documents in this period. Choose a shorter period.`);
      const q = new URLSearchParams({ documentType, 'date[$gte]': `${from}T00:00:00.000Z`, 'date[$lt]': `${next}T00:00:00.000Z`, $limit: String(LIMIT), $sort: 'date:asc' });
      if (cursor) q.set('$cursorNext', cursor);
      const res = await fetchJson(`${API}/${org}/payments?${q}`, { headers: headers(token) }, BRAND, fetchImpl);
      /** @type {any[]} */ const results = Array.isArray(res?.results) ? res.results : [];
      invoices.push(...results.map(mapInvoice));
      cursor = typeof res?.cursorNext === 'string' && results.length > 0 ? res.cursorNext : '';
    } while (cursor);
  }
  invoices.sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.number.localeCompare(b.number));
  return { conn: { token, org }, invoices };
}

/**
 * Reads the billed company (or member) for the ReAI customer.
 * Docs: https://developer.officernd.com/reference/companiescontroller_getitem_apiv2 (billingDetails) and
 * https://developer.officernd.com/reference/memberscontroller_getitem_apiv2.
 * @param {Conn} c
 * @param {Invoice} inv
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<InvoiceCustomer>}
 */
async function fetchCustomer(c, inv, fetchImpl) {
  const isCompany = Boolean(inv.companyId);
  if (!isCompany && !inv.memberId) throw new HttpError(400, `OfficeRnD ${inv.number} has no company or member.`);
  const r = await fetchJson(`${API}/${c.org}/${isCompany ? `companies/${encodeURIComponent(inv.companyId)}` : `members/${encodeURIComponent(inv.memberId)}`}`, { headers: headers(c.token) }, BRAND, fetchImpl);
  const billing = r?.billingDetails ?? {};
  const addr = billing?.billingAddress ?? r?.address ?? {};
  const country = String(addr?.country ?? '').trim();
  const orgnr = extractNorwegianOrg(String(billing?.registrationNumber ?? '')) || extractNorwegianOrg(String(billing?.vatNumber ?? ''));
  return {
    name: String(billing?.billingName || r?.name || 'OfficeRnD customer').trim().slice(0, 75),
    orgnr,
    email: String(r?.email ?? '').trim(),
    address: String(addr?.street ?? '').trim(),
    zip: String(addr?.zip ?? '').trim(),
    city: String(addr?.city ?? '').trim(),
    countryCode: /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : COUNTRIES[country.toLowerCase()] ?? (country ? '' : 'NO'),
    isPrivate: !isCompany && !orgnr,
  };
}

/**
 * Revenue account codes by id (normally a short list).
 * Docs: https://developer.officernd.com/reference/revenueaccountscontroller_getitems_apiv2.
 * @param {Conn} c
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function revenueCodes(c, fetchImpl) {
  /** @type {Map<string, string>} */ const map = new Map();
  let cursor = '';
  for (let page = 0; page < 4; page++) {
    const q = new URLSearchParams({ $limit: String(LIMIT) });
    if (cursor) q.set('$cursorNext', cursor);
    const res = await fetchJson(`${API}/${c.org}/revenue-accounts?${q}`, { headers: headers(c.token) }, BRAND, fetchImpl);
    /** @type {any[]} */ const results = Array.isArray(res?.results) ? res.results : [];
    for (const a of results) map.set(String(a?._id ?? ''), String(a?.code ?? '').trim());
    cursor = typeof res?.cursorNext === 'string' && results.length > 0 ? res.cursorNext : '';
    if (!cursor) break;
  }
  return map;
}

/**
 * Downloads the invoice PDF listed under the document's documents, as base64 ('' when none is a PDF up to 10 MiB).
 * Docs: https://developer.officernd.com/reference/paymentscontroller_getpaymentdocuments_apiv2 (name, url, type).
 * @param {Conn} c
 * @param {string} id
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function fetchPdf(c, id, fetchImpl) {
  try {
    const res = await fetchJson(`${API}/${c.org}/payments/${encodeURIComponent(id)}/documents`, { headers: headers(c.token) }, BRAND, fetchImpl);
    /** @type {any[]} */ const docs = Array.isArray(res) ? res : Array.isArray(res?.results) ? res.results : res ? [res] : [];
    const url = String(docs.find((d) => typeof d?.url === 'string')?.url ?? '');
    if (!url) return '';
    const file = await fetchImpl(assertPublicHttpsUrl(url).toString(), { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (!file.ok) return '';
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024 || String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') return '';
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  } catch {
    return '';
  }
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
      privateContact: c.isPrivate,
      ...(c.orgnr && c.countryCode === 'NO' ? { organizationNumber: c.orgnr } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.address ? { addressPart1: c.address } : {}),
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
  /** @type {Map<string, number>} */ const totals = new Map();
  for (const i of ready) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.netMinor + i.vatMinor);
  return reaiCard({
    eyebrow: 'OFFICERND → REAI INVOICES',
    title: `${state.invoices.length} documents in OfficeRnD`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Ready to import', value: String(ready.length), detail: 'Invoices and credit notes' })}
        ${reaiMetric({ label: 'Total incl. VAT', value: [...totals].map(([c, m]) => `${formatMinor(m)} ${c}`).join(' · ') || '0,00' })}
        ${reaiMetric({ label: 'Left in OfficeRnD', value: String(state.invoices.length - ready.length), detail: 'See the reason per row' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>Number</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th>Action</th></tr></thead>
        <tbody>${state.invoices.map((i, n) => html`<tr id="${SLUG}-row-${n}">
          <td class="mono">${i.issueDate}</td><td class="mono">${i.credit ? 'CN ' : ''}${i.number}</td>
          <td class="num">${formatMinor(i.netMinor)} ${i.currency}</td><td class="num">${formatMinor(i.vatMinor)}</td>
          <td>${i.problem
            ? reaiBadge({ text: i.problem, tone: 'warn' })
            : state.isSample || !state.conn
              ? html`<span class="muted-note">Demo only</span>`
              : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${n}" hx-swap="outerHTML">
                  <input type="hidden" name="invoiceId" value="${i.id}"><input type="hidden" name="token" value="${state.conn.token}">
                  <input type="hidden" name="org" value="${state.conn.org}"><input type="hidden" name="zeroVat" value="${state.zeroVat}">
                  <button type="submit" class="button primary">Import</button>
                </form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each document is imported with its OfficeRnD number, due date and PDF and booked by ReAI: customer receivable, sales per line and output VAT. Lines keep the revenue account code from OfficeRnD when it is a 3xxx account in ReAI, otherwise 3000, 3010, 3020 or 3100 by VAT rate. Credit notes are imported as negative invoices. Drafts and voided documents are left out.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample OfficeRnD invoices loaded. Connect to ReAI and fetch with your application credentials above.' }) : ''}
    `,
  });
}

/**
 * Imports one OfficeRnD invoice or credit note into ReAI (order + POST /api/invoices/import with snapshot lines, booked).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData} session
 * @param {Conn} conn
 * @param {string} invoiceId
 * @param {string} zeroVat
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function importInvoice(env, session, conn, invoiceId, zeroVat, fetchImpl = fetch) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const inv = mapInvoice(await fetchJson(`${API}/${conn.org}/payments/${encodeURIComponent(invoiceId)}`, { headers: headers(conn.token) }, BRAND, fetchImpl));
  if (inv.problem) throw new HttpError(400, `OfficeRnD ${inv.number || invoiceId}: ${inv.problem}.`);
  const externalReference = `officernd-${inv.id}`;
  const existing = /** @type {{ items: Array<{ id: number | null, customerId?: number | null, invoiceId?: number | null, invoiceNumber?: string | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { already: true, id: dup.invoiceId, number: String(dup.invoiceNumber ?? inv.number), createdCustomer: false, pdf: false };
  const [codes, accounts, revenue] = await Promise.all([
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } })),
    /** @type {Promise<Array<{ accountNumber: string }>>} */ (reaiRequest(env, '/api/chart-of-accounts/accounts', { ...auth, query: { accountNumberPrefix: '3', limit: '500' } })),
    inv.lines.some((l) => l.accountRef) ? revenueCodes(conn, fetchImpl) : Promise.resolve(new Map()),
  ]);
  const valid = new Set(accounts.map((a) => a.accountNumber));
  const lines = inv.lines.map((l) => {
    const code = revenue.get(l.accountRef) ?? '';
    const accountNumber = /^3[0-9]{3}$/.test(code) && valid.has(code) ? code : DEFAULT_SALES[String(l.ratePct)] ?? '3000';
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
    const customer = await ensureCustomer(env, auth, await fetchCustomer(conn, inv, fetchImpl));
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
        comment: `OfficeRnD ${inv.credit ? 'credit note' : 'invoice'} ${inv.number}`,
        orderLines: lines.map((l) => ({ itemName: l.itemName, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode })),
      },
    })).id;
  }
  const pdf = await fetchPdf(conn, inv.id, fetchImpl);
  const imported = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: 'officernd',
      sourceInstance: conn.org,
      externalId: inv.id,
      number: inv.number,
      customerId,
      issueDate: inv.issueDate,
      ...(inv.credit ? {} : { dueDate: inv.dueDate || inv.issueDate }),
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
      ...(pdf ? { originalPdf: { filename: `officernd-${inv.number}.pdf`.replace(/[^A-Za-z0-9._-]/g, '_'), contentBase64: pdf } } : {}),
    },
  }));
  return { already: false, id: imported.id, number: imported.number, createdCustomer, pdf: Boolean(pdf) };
}

/**
 * Handles /app/officernd/* routes.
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
          eyebrow: 'LIVE OFFICERND API V2',
          title: 'Fetch invoices and credit notes',
          body: html`<p class="muted-note">In OfficeRnD admin, open Settings → Data &amp; Extensibility → Developer Tools, create an application with read permission for payments, payment documents, revenue accounts, companies and members, and click View to copy the client ID and secret. Credentials are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="or-org">Organisation slug</label><input id="or-org" name="org" required placeholder="my-space" autocomplete="off"></div>
                <div class="field"><label for="or-id">Client ID</label><input id="or-id" name="clientId" required autocomplete="off"></div>
                <div class="field"><label for="or-secret">Client secret</label><input id="or-secret" name="clientSecret" type="password" required autocomplete="off"></div>
                <div class="field"><label for="or-from">Issue date from</label><input id="or-from" name="from" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="or-to">Issue date to</label><input id="or-to" name="to" type="date" value="${today}" required></div>
                <div class="field"><label for="or-zero">VAT code for 0 % lines</label><select id="or-zero" name="zeroVat"><option value="outside">Outside the VAT Act, for example office rent (unntatt)</option><option value="exempt">Zero rated (fritatt)</option></select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from OfficeRnD</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ invoices: SAMPLE, conn: null, zeroVat: 'outside', isSample: true }));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const fields = {};
    for (const [k, v] of form.entries()) fields[k] = String(v);
    const zeroVat = fields.zeroVat === 'exempt' ? 'exempt' : 'outside';
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const { conn, invoices } = await fetchApi(fields);
      if (invoices.length === 0) throw new HttpError(400, 'OfficeRnD has no invoices or credit notes issued in this period.');
      return htmlResponse(renderPreview({ invoices, conn, zeroVat, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const invoiceId = (fields.invoiceId ?? '').trim();
      const token = (fields.token ?? '').trim();
      if (!/^[0-9a-f]{24}$/i.test(invoiceId) || !token) throw new HttpError(400, 'Fetch the invoices from OfficeRnD again.');
      const r = await importInvoice(env, session, { token, org: orgSlug(fields.org ?? '') }, invoiceId, zeroVat);
      const link = html`<a href="${reaiOrigin(env)}/invoice/${r.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Invoice ${r.number} ↗</a>`;
      return htmlResponse(html`<tr><td colspan="5">${reaiBadge({ text: r.already ? 'Already in ReAI' : 'Imported and booked', tone: r.already ? 'warn' : 'success' })} ${link}${r.createdCustomer ? ' · new customer' : ''}${r.already || r.pdf ? '' : ' · no PDF from OfficeRnD'}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
