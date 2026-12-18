// @ts-check
import { num } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { currentMonthIso, formatMinor, monthBounds } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * Amounts are minor units (øre/cents), signed as they should appear in ReAI: credit notes are negative.
 * @typedef {{ name: string, quantity: number, unitPrice: number, discount: number, rate: number, netMinor: number, totalMinor: number, text: boolean }} SrItem
 * @typedef {{ name: string, orgnr: string, email: string, address: string, address2: string, zip: string, city: string, countryCode: string, country: string }} SrCustomer
 * @typedef {{ kind: 'invoice' | 'credit', number: number, creditedNumber: number, date: string, dueDate: string, orderDate: string, deliveryDate: string, currency: string, kid: string, ourReference: string, yourReference: string, orderNumber: string, totalMinor: number, taxMinor: number, balanceMinor: number, originatorId: string, customer: SrCustomer, items: SrItem[], problem: string }} SrDoc
 * @typedef {{ id: string, name: string, orgnr: string }} SrOriginator
 * @typedef {{ code: string, rate: number, vatType: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'sendregning';
const BRAND = 'SendRegning';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'SendRegning Invoices to ReAI';
const LEAD = 'Fetch the invoices and credit notes issued in SendRegning in one month and import each into ReAI with its SendRegning number, lines, VAT and KID, booked as a normal invoice.';
const API = 'https://www.sendregning.no';
const PER_PAGE = 100;
const MAX_PAGES_PER_STATE = 5;
const MAX_CREDIT_PAGES = 10;
const COUNTRIES = /** @type {Record<string, string>} */ ({ '': 'NO', norge: 'NO', noreg: 'NO', norway: 'NO', sverige: 'SE', sweden: 'SE', danmark: 'DK', denmark: 'DK', finland: 'FI', suomi: 'FI', island: 'IS', iceland: 'IS', tyskland: 'DE', germany: 'DE', storbritannia: 'GB', 'united kingdom': 'GB' });

/** @param {unknown} v */
const minor = (v) => Math.round(num(v) * 100);
/** @param {unknown} v */
const day = (v) => (typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(v) ? v.slice(0, 10) : '');
/** @param {unknown} v */
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Basic credentials as UTF-8 bytes (passwords may contain æøå). @param {string} user @param {string} password */
function basicAuth(user, password) {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `Basic ${btoa(bin)}`;
}

/**
 * One GET against the SendRegning API. Pagination metadata is in the Link header (rel="next").
 * Docs: https://sendregning.github.io/guides/authentication/, /guides/versioning/, /guides/pagination/
 * @param {string} path
 * @param {{ auth: string, originatorId?: string }} cred
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<{ data: any, hasNext: boolean }>}
 */
async function srGet(path, cred, fetchImpl) {
  /** @type {Record<string, string>} */
  const headers = { authorization: cred.auth, accept: 'application/json', 'api-version': '1.0' };
  if (cred.originatorId) headers['originator-id'] = cred.originatorId;
  const res = await fetchImpl(`${API}${path}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (res.status === 401) throw new HttpError(400, 'SendRegning rejected the email or password.');
  if (res.status === 403) throw new HttpError(400, 'SendRegning refused access to this account. Check the account ID and that the account is active.');
  if (res.status === 429) throw new HttpError(429, 'SendRegning rate limit reached. Try again in a minute.');
  if (res.status >= 300 && res.status < 400) throw new HttpError(400, `SendRegning redirected the request (HTTP ${res.status}).`);
  if (!res.ok) throw new HttpError(400, `SendRegning returned HTTP ${res.status} for ${path.split('?')[0]}.`);
  const link = res.headers.get('link') ?? '';
  return { data: await res.json(), hasNext: /rel="?next"?/.test(link) };
}

/**
 * Maps one SendRegning invoice or credit note (documented response of GET /invoices/{state} and
 * GET /invoices/credit-notes) into a signed document.
 * @param {any} raw
 * @param {'invoice' | 'credit'} kind
 * @param {string} originatorId
 * @returns {SrDoc}
 */
export function mapDoc(raw, kind, originatorId) {
  const totalRaw = minor(raw?.total);
  const sign = kind === 'credit' && totalRaw > 0 ? -1 : 1;
  /** @type {SrItem[]} */
  const items = [];
  for (const it of /** @type {any[]} */ (Array.isArray(raw?.items) ? raw.items : [])) {
    const netMinor = sign * minor(it?.totalWithoutTax);
    const totalMinor = sign * minor(it?.total);
    const name = str(it?.description) || str(it?.productCode) || 'Item';
    items.push({
      name: name.slice(0, 200),
      quantity: num(it?.quantity),
      unitPrice: num(it?.unitPrice),
      discount: num(it?.discount),
      rate: num(it?.taxRate),
      netMinor,
      totalMinor,
      text: netMinor === 0 && totalMinor === 0,
    });
  }
  const r = raw?.recipient ?? {};
  const country = str(r?.address?.country);
  const doc = /** @type {SrDoc} */ ({
    kind,
    number: Number(raw?.number ?? 0),
    creditedNumber: Number(raw?.creditedInvoiceNumber ?? 0),
    date: day(raw?.invoiceDate),
    dueDate: kind === 'invoice' ? day(raw?.dueDate) : '',
    orderDate: day(raw?.orderDate),
    deliveryDate: day(raw?.deliveryDate),
    currency: str(raw?.currency).toUpperCase() || 'NOK',
    kid: str(raw?.kid),
    ourReference: str(raw?.ourReference),
    yourReference: str(raw?.yourReference),
    orderNumber: str(raw?.orderNumber),
    totalMinor: sign * totalRaw,
    taxMinor: sign * minor(raw?.tax),
    balanceMinor: minor(raw?.currentBalance),
    originatorId,
    customer: {
      name: str(r?.name),
      orgnr: extractNorwegianOrg(str(r?.organisationNumber)),
      email: str(r?.email),
      address: str(r?.address?.address1),
      address2: str(r?.address?.address2),
      zip: str(r?.address?.zip),
      city: str(r?.address?.city),
      countryCode: COUNTRIES[country.toLowerCase()] ?? '',
      country,
    },
    items,
    problem: '',
  });
  doc.problem = docProblem(doc);
  return doc;
}

/** @param {SrDoc} d */
function docProblem(d) {
  if (!Number.isInteger(d.number) || d.number <= 0) return 'No document number';
  if (!d.date) return 'No invoice date';
  if (d.kind === 'invoice' && !d.dueDate) return 'No due date';
  if (!/^[A-Z]{3}$/.test(d.currency)) return 'No currency';
  if (!d.customer.name) return 'No recipient';
  const priced = d.items.filter((i) => !i.text);
  if (priced.length === 0) return 'No lines';
  if (priced.some((i) => ![0, 12, 15, 25].includes(i.rate))) return 'VAT rate other than 25, 15, 12 or 0%';
  const lineTotal = d.items.reduce((s, i) => s + i.totalMinor, 0);
  if (Math.abs(lineTotal - d.totalMinor) > 100) return 'Lines do not add up to the total';
  if (d.kind === 'invoice' ? d.totalMinor <= 0 : d.totalMinor >= 0) return d.kind === 'invoice' ? 'Invoice total is not positive' : 'Credit note total is not negative';
  return '';
}

/**
 * Resolves the SendRegning account (originator): the one given, or the only one the login can use.
 * Docs: https://sendregning.github.io/guides/general-ledger/ (GET /user/originators) and
 * https://sendregning.github.io/api/originators/get/ (GET /originators/current).
 * @param {{ auth: string, originatorId?: string }} cred
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<SrOriginator>}
 */
async function resolveOriginator(cred, fetchImpl) {
  let id = cred.originatorId ?? '';
  if (!id) {
    const { data } = await srGet('/user/originators', cred, fetchImpl);
    /** @type {any[]} */ const list = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    if (list.length > 1) throw new HttpError(400, `Your SendRegning login has several accounts. Enter the account ID: ${list.map((o) => `${str(o?.name)} (${str(o?.id)})`).join(', ')}.`);
    id = str(list[0]?.id);
  }
  const { data: cur } = await srGet('/originators/current', { ...cred, ...(id ? { originatorId: id } : {}) }, fetchImpl);
  const resolved = str(cur?.id) || id;
  if (!/^[0-9]+$/.test(resolved)) throw new HttpError(400, 'SendRegning did not return the account ID.');
  return { id: resolved, name: str(cur?.name), orgnr: extractNorwegianOrg(str(cur?.organisation?.number)) };
}

/**
 * Fetches all invoices and credit notes dated in one month.
 * Docs: https://sendregning.github.io/api/invoices/list/ (GET /invoices/paid|due|not-due?from&to, by invoice date,
 * paginated with perPage/page) and https://sendregning.github.io/api/credit-notes/list/ (GET /invoices/credit-notes, paginated).
 * @param {Record<string, string>} creds `email`, `password`, optional `originatorId`, `month` (YYYY-MM)
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ originator: SrOriginator, month: string, docs: SrDoc[], creditNotesPartial: boolean }>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const email = (creds.email ?? '').trim();
  const password = creds.password ?? '';
  if (!email || !password) throw new HttpError(400, 'Enter your SendRegning email and password.');
  const originatorInput = (creds.originatorId ?? '').trim();
  if (originatorInput && !/^[0-9]+$/.test(originatorInput)) throw new HttpError(400, 'The SendRegning account ID is a number.');
  const bounds = monthBounds((creds.month ?? '').trim());
  const base = { auth: basicAuth(email, password), ...(originatorInput ? { originatorId: originatorInput } : {}) };
  const originator = await resolveOriginator(base, fetchImpl);
  const cred = { ...base, originatorId: originator.id };
  /** @param {string} d */
  const inMonth = (d) => d >= bounds.start && d <= bounds.lastDay;

  /** @type {Map<string, SrDoc>} */
  const docs = new Map();
  for (const state of ['paid', 'due', 'not-due']) {
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES_PER_STATE) throw new HttpError(400, `SendRegning has more than ${MAX_PAGES_PER_STATE * PER_PAGE} ${state} invoices in ${bounds.month}. Contact ReAI support for a larger import.`);
      const { data, hasNext } = await srGet(`/invoices/${state}?from=${bounds.start}&to=${bounds.lastDay}&perPage=${PER_PAGE}&page=${page}`, cred, fetchImpl);
      /** @type {any[]} */ const list = Array.isArray(data) ? data : [];
      for (const raw of list) {
        const d = mapDoc(raw, 'invoice', originator.id);
        if (inMonth(d.date)) docs.set(`invoice-${d.number}`, d);
      }
      if (!hasNext || list.length === 0) break;
    }
  }
  let creditNotesPartial = false;
  for (let page = 1; ; page++) {
    if (page > MAX_CREDIT_PAGES) {
      creditNotesPartial = true;
      break;
    }
    const { data, hasNext } = await srGet(`/invoices/credit-notes?perPage=${PER_PAGE}&page=${page}`, cred, fetchImpl);
    /** @type {any[]} */ const list = Array.isArray(data) ? data : [];
    const mapped = list.map((raw) => mapDoc(raw, 'credit', originator.id));
    for (const d of mapped) if (inMonth(d.date)) docs.set(`credit-${d.number}`, d);
    // The list is newest first; stop once a whole page predates the month.
    if (!hasNext || list.length === 0 || mapped.every((d) => d.date !== '' && d.date < bounds.start)) break;
  }
  const sorted = [...docs.values()].sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
  return { originator, month: bounds.month, docs: sorted, creditNotesPartial };
}

/** @param {VatCode[]} codes @param {number} ratePct @param {boolean} foreign */
function lineVatCode(codes, ratePct, foreign) {
  const usable = codes.filter((c) => !c.reverseCharge && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0
    ? usable.find((c) => c.vatType === 'output_vat')
    : (foreign ? usable.find((c) => c.code === '52') : undefined) ?? usable.find((c) => c.vatType === 'exempt') ?? usable.find((c) => c.vatType === 'outside_scope');
  if (!match) throw new HttpError(400, `ReAI has no invoice VAT code for ${ratePct}% in this company.`);
  return match.code;
}

/**
 * Order lines excl. VAT. A line keeps quantity, unit price and whole-number discount when ReAI arrives at the same
 * net amount; otherwise it becomes quantity 1 at the SendRegning line net.
 * @param {SrDoc} d @param {VatCode[]} codes
 */
export function orderLines(d, codes) {
  const foreign = d.customer.countryCode !== 'NO';
  return d.items.map((i) => {
    if (i.text) return { itemName: i.name, quantity: 0, unitPrice: 0 };
    const sign = i.netMinor < 0 ? -1 : 1;
    const qC = Math.round(i.quantity * 100);
    const uC = Math.round(i.unitPrice * 100);
    const twoDecimals = Math.abs(qC - i.quantity * 100) < 1e-6 && Math.abs(uC - i.unitPrice * 100) < 1e-6;
    const wholeDiscount = Number.isInteger(i.discount) && i.discount >= 0 && i.discount < 100;
    const exact = twoDecimals && wholeDiscount && qC > 0 && Math.round((qC * uC * (100 - i.discount)) / 10000) === Math.abs(i.netMinor);
    const vatCode = lineVatCode(codes, i.rate, foreign);
    if (exact) return { itemName: i.name, quantity: qC / 100, unitPrice: (sign * uC) / 100, ...(i.discount > 0 ? { discount: i.discount } : {}), vatCode };
    const detail = `${i.quantity} x ${i.unitPrice.toFixed(2)}${i.discount ? `, ${i.discount}% discount` : ''}`;
    return { itemName: `${i.name} (${detail})`.slice(0, 200), quantity: 1, unitPrice: i.netMinor / 100, vatCode };
  });
}

/**
 * Finds the ReAI customer by organization number, then email, then exact name, or creates it.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {SrCustomer} c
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
  if (!c.countryCode) throw new HttpError(400, `Create the customer ${c.name} (${c.country}) in ReAI first.`);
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
      countryCode: c.countryCode,
    },
  }));
  return { id: created.id, created: true };
}

/** @param {unknown} parsed @returns {SrDoc} */
function validDoc(parsed) {
  const d = /** @type {SrDoc} */ (parsed);
  const ok = d && (d.kind === 'invoice' || d.kind === 'credit') && Number.isInteger(d.number) && d.number > 0 && /^[0-9]+$/.test(String(d.originatorId ?? ''))
    && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.date ?? '') && Number.isInteger(d.totalMinor) && Array.isArray(d.items) && d.customer && typeof d.customer.name === 'string'
    && d.items.every((i) => Number.isInteger(i.netMinor) && Number.isInteger(i.totalMinor) && typeof i.name === 'string' && Number.isFinite(i.quantity) && Number.isFinite(i.unitPrice) && Number.isFinite(i.discount) && Number.isFinite(i.rate));
  if (!ok) throw new HttpError(400, 'Fetch the documents from SendRegning again.');
  const problem = docProblem(d);
  if (problem) throw new HttpError(400, `${BRAND} ${d.number}: ${problem}.`);
  return d;
}

/**
 * Imports one SendRegning document: order with the lines, then POST /api/invoices/import (accounting book).
 * A credit note is then applied to the credited invoice when that invoice is in ReAI and still open.
 * @param {import('../../lib/types.d.ts').Env} env @param {{ token: string, tenantId: number }} auth @param {SrDoc} d
 */
export async function importDoc(env, auth, d) {
  const externalReference = `sendregning-${d.originatorId}-${d.kind}-${d.number}`;
  const existing = /** @type {{ items: Array<{ id: number | null, number: string, invoiceId?: number | null, invoiceNumber?: string | null, amounts?: { totalAmount?: number } }> }} */ (
    await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } })
  );
  const dup = existing.items[0];
  if (dup?.id && dup.invoiceId) return { status: 'exists', number: String(dup.invoiceNumber ?? d.number), href: `${reaiOrigin(env)}/invoice/${dup.invoiceId}?tenantId=${auth.tenantId}`, note: '' };
  /** @type {{ id: number, number: string, totalMinor: number }} */
  let order;
  let createdCustomer = false;
  if (dup?.id) {
    order = { id: dup.id, number: dup.number, totalMinor: minor(dup.amounts?.totalAmount) };
  } else {
    const codes = /** @type {VatCode[]} */ (await reaiRequest(env, '/api/vat-codes', { ...auth, query: { usage: 'customer_invoice' } }));
    const lines = orderLines(d, codes);
    const customer = await ensureCustomer(env, auth, d.customer);
    createdCustomer = customer.created;
    const dueDays = d.dueDate ? Math.max(0, Math.round((Date.parse(d.dueDate) - Date.parse(d.date)) / 86_400_000)) : 0;
    const refs = [d.orderNumber ? `order ${d.orderNumber}` : '', d.ourReference ? `our ref. ${d.ourReference}` : ''].filter(Boolean).join(' · ');
    const created = /** @type {{ id: number, number: string, amounts: { totalAmount: number } }} */ (await reaiRequest(env, '/api/orders', {
      ...auth,
      method: 'POST',
      body: {
        customerId: customer.id,
        currencyCode: d.currency,
        daysUntilDue: dueDays,
        issueDate: d.date,
        orderDate: d.orderDate && d.orderDate <= d.date ? d.orderDate : d.date,
        ...(d.deliveryDate ? { deliveryDate: d.deliveryDate } : {}),
        externalReference,
        ...(d.yourReference ? { buyerReference: d.yourReference.slice(0, 200) } : {}),
        comment: `${BRAND} ${d.kind === 'credit' ? `credit note ${d.number}${d.creditedNumber ? ` for invoice ${d.creditedNumber}` : ''}` : `invoice ${d.number}`}${refs ? ` · ${refs}` : ''}`.slice(0, 500),
        orderLines: lines,
      },
    }));
    order = { id: created.id, number: created.number, totalMinor: minor(created.amounts?.totalAmount) };
  }
  // SendRegning rounds VAT per rate group, ReAI per line: keep the payable total and post the difference as rounding.
  const roundingMinor = d.totalMinor - order.totalMinor;
  if (Math.abs(roundingMinor) > 100) throw new HttpError(400, `ReAI order ${order.number} totals ${formatMinor(order.totalMinor)} but ${BRAND} ${d.number} totals ${formatMinor(d.totalMinor)}. Check the order in ReAI.`);
  const invoice = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/invoices/import', {
    ...auth,
    method: 'POST',
    body: {
      source: SLUG,
      sourceInstance: d.originatorId,
      externalId: `${d.kind}-${d.number}`,
      number: String(d.number),
      issueDate: d.date,
      ...(d.kind === 'invoice' ? { dueDate: d.dueDate } : {}),
      accounting: 'book',
      orderId: order.id,
      ...(d.kid && d.kid !== String(d.number) ? { paymentReference: d.kid.slice(0, 100) } : {}),
      ...(roundingMinor !== 0 ? { payableRoundingAmount: roundingMinor / 100 } : {}),
    },
  }));
  let note = createdCustomer ? 'new customer' : '';
  if (d.kind === 'credit' && d.creditedNumber > 0) {
    note = [note, await applyCredit(env, auth, invoice.id, d)].filter(Boolean).join(' · ');
  }
  return { status: 'imported', number: invoice.number, href: invoice.webUrl ?? `${reaiOrigin(env)}/invoice/${invoice.id}?tenantId=${auth.tenantId}`, note };
}

/** @param {import('../../lib/types.d.ts').Env} env @param {{ token: string, tenantId: number }} auth @param {number} creditNoteId @param {SrDoc} d */
async function applyCredit(env, auth, creditNoteId, d) {
  const found = /** @type {{ items: Array<{ id: number, number: string, outstanding?: number }> }} */ (await reaiRequest(env, '/api/invoices', {
    ...auth,
    query: { invoiceNumber: String(d.creditedNumber), type: 'invoice', startDate: '2003-01-01', endDate: d.date, pageSize: '5' },
  }));
  const target = found.items.find((i) => String(i.number) === String(d.creditedNumber));
  if (!target) return `invoice ${d.creditedNumber} is not in ReAI, apply the credit note there later`;
  try {
    await reaiRequest(env, `/api/invoices/${target.id}/manual-credit-note-applications`, { ...auth, method: 'POST', body: { creditNoteId } });
    return `applied to invoice ${d.creditedNumber}`;
  } catch (err) {
    return `not applied to invoice ${d.creditedNumber} (${err instanceof Error ? err.message : 'failed'})`;
  }
}

/** @returns {{ originator: SrOriginator, month: string, docs: SrDoc[], creditNotesPartial: boolean }} */
function sampleData() {
  const recipient = { number: 7, customerNumber: 'p23', name: 'Kari Nordmann', email: 'post+kari@aiak.no', address: { address1: 'Karl Johans gate 1', address2: '', zip: '0154', city: 'OSLO', country: 'NORGE' }, organisationNumber: '', icd: '9908' };
  const items = [
    { number: 1, quantity: 10, productCode: 'pc1', description: 'first item', unitPrice: 12.12, discount: 10, taxRate: 25, total: 136.35, totalWithoutTax: 109.08 },
    { number: 2, quantity: 12.12, productCode: 'pc2', description: 'second item', unitPrice: 22.22, discount: 20, taxRate: 15, total: 247.77, totalWithoutTax: 215.45 },
  ];
  return {
    originator: { id: '67890', name: 'Eksempel AS', orgnr: '' },
    month: '2026-10',
    creditNotesPartial: false,
    docs: [
      mapDoc({ number: 1123, credit: false, orderNumber: 'order_152', invoiceDate: '2026-10-01', dueDate: '2026-10-15', orderDate: '2026-09-28', ourReference: 'Ola Nordmann', yourReference: 'Kari Nordmann', kid: '0011232', tax: 59.59, total: 384.12, currency: 'NOK', recipient, items, currentBalance: 0 }, 'invoice', '67890'),
      mapDoc({ number: 1124, creditedInvoiceNumber: 1123, invoiceDate: '2026-10-20', tax: 27.27, total: 136.35, currency: 'NOK', recipient, items: [items[0]], currentBalance: 0 }, 'credit', '67890'),
    ],
  };
}

/** @param {{ originator: SrOriginator, month: string, docs: SrDoc[], creditNotesPartial: boolean, orgWarning: string, isSample: boolean }} state */
function renderPreview(state) {
  const ready = state.docs.filter((d) => !d.problem);
  const sumBy = /** @param {'invoice' | 'credit'} k */ (k) => ready.filter((d) => d.kind === k).reduce((s, d) => s + d.totalMinor, 0);
  const currencies = [...new Set(ready.map((d) => d.currency))].join(', ') || 'NOK';
  return reaiCard({
    eyebrow: 'SENDREGNING → REAI INVOICES',
    title: `${state.originator.name || `Account ${state.originator.id}`} · ${state.month}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} of ${state.docs.length} ready`, tone: ready.length === state.docs.length && ready.length > 0 ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Invoices', value: `${formatMinor(sumBy('invoice'))}`, detail: `${currencies} incl. VAT` })}
        ${reaiMetric({ label: 'Credit notes', value: `${formatMinor(sumBy('credit'))}`, detail: `${currencies} incl. VAT` })}
        ${reaiMetric({ label: 'Left in SendRegning', value: String(state.docs.length - ready.length), detail: 'See the reason on each row' })}
      </div>
      ${state.orgWarning ? reaiCallout({ tone: 'warn', title: 'Check the company', body: state.orgWarning }) : ''}
      ${state.creditNotesPartial ? reaiCallout({ tone: 'warn', body: 'SendRegning has many credit notes. Only the newest were checked, so older credit notes from this month may be missing.' }) : ''}
      ${state.docs.length === 0
        ? reaiCallout({ tone: 'info', body: `No invoices or credit notes dated ${state.month} in SendRegning.` })
        : html`<div class="table-wrap"><table class="data-table">
          <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th class="num">Excl. VAT</th><th class="num">VAT</th><th class="num">Total</th><th>Action</th></tr></thead>
          <tbody>${state.docs.map((d) => html`<tr id="${SLUG}-row-${d.kind}-${d.number}">
            <td class="mono">${d.date}</td>
            <td class="mono">${d.kind === 'credit' ? `Credit note ${d.number}` : `Invoice ${d.number}`}${d.kind === 'credit' && d.creditedNumber ? html`<div class="muted-note">for invoice ${d.creditedNumber}</div>` : ''}</td>
            <td>${d.customer.name}${d.customer.orgnr ? html`<div class="muted-note">${d.customer.orgnr}</div>` : ''}</td>
            <td class="num">${formatMinor(d.totalMinor - d.taxMinor)} ${d.currency}</td>
            <td class="num">${formatMinor(d.taxMinor)}</td>
            <td class="num">${formatMinor(d.totalMinor)}${d.kind === 'invoice' ? html`<div class="muted-note">${d.balanceMinor === 0 ? 'Settled in SendRegning' : `Open ${formatMinor(d.balanceMinor)}`}</div>` : ''}</td>
            <td>${d.problem
              ? reaiBadge({ text: d.problem, tone: 'warn' })
              : state.isSample
                ? html`<span class="muted-note">Demo only</span>`
                : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-row-${d.kind}-${d.number}" hx-swap="outerHTML">
                    <input type="hidden" name="docJson" value="${JSON.stringify(d)}">
                    <button type="submit" class="button primary">Import</button>
                  </form>`}</td>
          </tr>`)}</tbody>
        </table></div>`}
      <p class="muted-note">Each document becomes a ReAI order with the SendRegning lines and is imported as an invoice or credit note with the SendRegning number and KID, booked to receivables, sales and output VAT. Payments are not imported: match them in ReAI bank reconciliation. A credit note is applied to the credited invoice when that invoice is in ReAI and still open.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Sample SendRegning documents loaded. Connect to ReAI and fetch with your SendRegning login above.' }) : ''}
    `,
  });
}

/**
 * Handles /app/sendregning/* routes.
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
      <section class="app-intro"><p class="eyebrow">INVOICING</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE SENDREGNING API',
          title: 'Fetch invoices and credit notes',
          body: html`<p class="muted-note">SendRegning's API uses your normal SendRegning login. The account ID is needed only when your login has access to several SendRegning accounts. The login is used only for these requests and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="sr-email">SendRegning email</label><input id="sr-email" name="email" type="email" autocomplete="off" required></div>
                <div class="field"><label for="sr-password">Password</label><input id="sr-password" name="password" type="password" autocomplete="off" required></div>
                <div class="field"><label for="sr-originator">Account ID (optional)</label><input id="sr-originator" name="originatorId" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"></div>
                <div class="field"><label for="sr-month">Invoice month</label><input id="sr-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${currentMonthIso()}" required placeholder="YYYY-MM"></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from SendRegning</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview({ ...sampleData(), orgWarning: '', isSample: true }));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      const result = await fetchApi({ email: String(form.get('email') ?? ''), password: String(form.get('password') ?? ''), originatorId: String(form.get('originatorId') ?? ''), month: String(form.get('month') ?? '') });
      let orgWarning = '';
      const session = await readSession(env, request);
      if (session && session.tenantId > 0 && result.originator.orgnr) {
        const settings = /** @type {import('../../lib/types.d.ts').CompanySettings} */ (await reaiRequest(env, '/api/company-settings', { token: session.accessToken, tenantId: session.tenantId }));
        const reaiOrg = extractNorwegianOrg(settings.company.organizationNumber ?? '');
        if (reaiOrg && reaiOrg !== result.originator.orgnr) orgWarning = `The SendRegning account belongs to ${result.originator.orgnr}, but the selected ReAI company is ${reaiOrg}.`;
      }
      return htmlResponse(renderPreview({ ...result, orgWarning, isSample: false }));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const d = validDoc(JSON.parse(String(form.get('docJson') ?? '{}')));
      const r = await importDoc(env, { token: session.accessToken, tenantId: session.tenantId }, d);
      const label = d.kind === 'credit' ? 'Credit note' : 'Invoice';
      return htmlResponse(html`<tr><td colspan="7">${reaiBadge({ text: r.status === 'exists' ? `${label} ${d.number} already in ReAI` : `Imported ${label.toLowerCase()} ${r.number}`, tone: r.status === 'exists' ? 'warn' : 'success' })} <a href="${r.href}" target="_blank" rel="noopener">Open in ReAI ↗</a>${r.note ? ` · ${r.note}` : ''}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
