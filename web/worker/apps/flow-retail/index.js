// @ts-check
import { pairVoucherRows } from '../../lib/voucher-rows.js';
import { isoDate, num, renderApiFetchCard, retryAfterSeconds } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { extractNorwegianOrg } from '../../lib/norway.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * One posting after deduplication, account mapping and VAT handling. `signedMinor` is øre, debit positive.
 * Sales lines carry the Flow Retail VAT code (with VAT added back when Flow posts it on 27xx) and, when Flow's
 * VAT list gives it, the rate in percent.
 * @typedef {{ account: string, flowAccount: string, text: string, signedMinor: number, vatCode: string, ratePct: number | null, kind: 'sales' | 'other' }} FlowLine
 */
/**
 * One store and one day. Only `ready` days can be booked.
 * @typedef {{ storeUid: string, storeName: string, organizationUid: string, vatNumber: string, date: string, status: 'ready' | 'empty' | 'unbalanced' | 'open' | 'error', message: string, lines: FlowLine[], debitMinor: number, creditMinor: number, vatMinor: number }} DayVoucher
 */
/** @typedef {{ days: DayVoucher[], flowCalls: number, vatInfo: boolean }} FetchResult */
/** @typedef {{ code: string, rate: number, vatType: string, amountBasis: string, reverseCharge: boolean }} VatCode */
/** @typedef {{ accountNumber: string, restrictedToSystemUsage: boolean, subsidiaryLedger: { type: string } | null }} ChartRow */
/** @typedef {{ v: DayVoucher, state: 'booked' | 'exists' | 'queued' | 'error', id?: number, number?: string, note: string }} BookStatus */
/** @typedef {import('../../lib/api-http.js').FetchLike} FetchLike */

const SLUG = 'flow-retail';
const BRAND = 'Flow Retail';
const BASE_PATH = '/app/flow-retail';
const TITLE = 'Flow Retail Daily Accounting';
const EYEBROW = 'RETAIL POS · NORWAY';
const LEAD = 'Book the Flow Retail accounting report as one balanced ReAI review voucher per store and day, with the accounts and VAT codes mapped in Flow Retail and the report PDF attached.';
const API_HINT = 'In Flow Retail Admin, create an Integration user (API user) with the Reporting permission and generate an integration token. API access is included from Flow Pro. Leave stores blank to include every active store in the organization.';
const API = 'https://api.flowretail.com/v2';
const SECTIONS = /** @type {const} */ (['asset', 'debet', 'credit', 'ledger']);
const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** Most days in one fetch, so a month for one store fits. */
const MAX_DAYS = 31;
/** Flow Retail calls per fetch: stores list, VAT list, VAT types per store and one report per store and day. */
const MAX_FLOW_CALLS = 40;
/** Vouchers created (or report PDFs attached) per book action; each costs up to 3 subrequests. */
const BOOK_BATCH = 8;
const STORE_PAGE_SIZE = 200;
/** ReAI caps chart-of-accounts searches at 100 rows. */
const CHART_LIMIT = 100;
const FLOW_CONCURRENCY = 4;

/**
 * Calendar day in Europe/Oslo.
 * @param {Date} [at]
 */
export function osloToday(at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** @param {string} day @param {number} n */
function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Runs `fn` over `items` with at most `limit` calls in flight, keeping order.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, fn) {
  /** @type {R[]} */ const out = [];
  for (let i = 0; i < items.length; i += limit) out.push(...await Promise.all(items.slice(i, i + limit).map(fn)));
  return out;
}

/**
 * One Flow Retail API call. Errors use Flow's documented envelope `{ code, message, logId }`
 * (https://docs.flowretail.com/docs/developers/errors-and-troubleshooting.md).
 * @param {string} url
 * @param {RequestInit} init
 * @param {FetchLike} fetchImpl
 * @param {string} [accept]
 * @returns {Promise<Response>}
 */
async function flowCall(url, init, fetchImpl, accept = 'application/json') {
  const res = await fetchImpl(url, {
    ...init,
    headers: { ...(/** @type {Record<string, string>} */ (init.headers ?? {})), accept },
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.ok) return res;
  if (res.status === 429) {
    const wait = retryAfterSeconds(res);
    throw new HttpError(429, `Flow Retail asked us to slow down.${wait ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
  }
  let detail = '';
  try {
    const e = /** @type {{ code?: unknown, message?: unknown, logId?: unknown }} */ (await res.json());
    const code = typeof e.code === 'string' ? e.code : '';
    const message = typeof e.message === 'string' ? e.message : '';
    const logId = typeof e.logId === 'string' ? e.logId : '';
    detail = `${code || message ? ` (${[code, message].filter(Boolean).join(': ')})` : ''}${logId ? `. Flow Retail log id ${logId}` : ''}`;
  } catch {
    // Not the JSON envelope.
  }
  const what = res.status === 401
    ? 'rejected the integration token'
    : res.status === 403
      ? 'denied access. Give the integration user the Reporting permission and access to the store'
      : res.status === 404
        ? 'found nothing. Check that the tenant id and the token belong to the same Flow Retail client'
        : res.status >= 300 && res.status < 400
          ? `redirected the request (HTTP ${res.status})`
          : `returned HTTP ${res.status}`;
  throw new HttpError(res.status === 401 ? 401 : res.status >= 500 ? 502 : 400, `Flow Retail ${what}${detail}.`);
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @param {FetchLike} fetchImpl
 * @returns {Promise<any>}
 */
async function flowJson(url, init, fetchImpl) {
  return (await flowCall(url, init, fetchImpl)).json();
}

/**
 * Parses `flow=reai` account mapping lines.
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function parseMapping(text) {
  /** @type {Map<string, string>} */ const map = new Map();
  for (const raw of text.split(/\r?\n|,/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([A-Za-z0-9]{1,20})\s*=\s*([0-9]{4})$/.exec(line);
    if (!m || !m[1] || !m[2]) throw new HttpError(400, `Write each account mapping as flow=reai, for example 1500=1570 (not "${line.slice(0, 40)}").`);
    map.set(m[1], m[2]);
  }
  return map;
}

/**
 * Builds the VAT context of one store: Flow VAT code rates (GET /vat, integer rates with two implied
 * decimals) and the store's VAT type mapping (GET …/accountingConfigs/vatTypes: `vatCodes[{ vatCodeUid, value }]`
 * and `balance`, the VAT type for balance transactions). A report `vatCode` is resolved either as a Flow
 * `vatCodeUid` or as a mapped `value`; a value mapped from codes with different rates stays unresolved.
 * @param {any} vatList
 * @param {any} vatTypes
 * @returns {{ rates: Map<string, number>, balanceCode: string }}
 */
export function vatContext(vatList, vatTypes) {
  /** @type {Map<string, number>} */ const byUid = new Map();
  for (const v of Array.isArray(vatList?.items) ? vatList.items : []) {
    if (typeof v?.vatCodeUid === 'string' && Number.isFinite(Number(v.rate))) byUid.set(v.vatCodeUid, Number(v.rate) / 100);
  }
  /** @type {Map<string, number>} */ const rates = new Map(byUid);
  /** @type {Map<string, Set<number>>} */ const byValue = new Map();
  for (const m of Array.isArray(vatTypes?.vatCodes) ? vatTypes.vatCodes : []) {
    const value = String(m?.value ?? '').trim();
    const rate = byUid.get(String(m?.vatCodeUid ?? ''));
    if (!value || rate === undefined) continue;
    byValue.set(value, (byValue.get(value) ?? new Set()).add(rate));
  }
  for (const [value, set] of byValue) {
    if (set.size === 1) rates.set(value, /** @type {number} */ ([...set][0]));
    else rates.delete(value);
  }
  return { rates, balanceCode: String(vatTypes?.balance ?? '').trim() };
}

/**
 * Turns one Flow Retail accounting report (POST /tenants/{tenantUid}/reports/accounting for one store and day)
 * into voucher lines. Throws HttpError with a message for the day's status when the report cannot be booked safely.
 *
 * - All amounts are integers with two implied decimals (øre).
 * - The four arrays share one posting shape and their relation is undocumented: a posting repeated in several
 *   arrays is counted once, repeats inside one array are kept (the highest count across arrays wins).
 * - Revenue (ReAI account 3xxx with a VAT code other than none) keeps Flow's VAT code; VAT that Flow posts on 27xx
 *   is added back to the revenue lines with the same code, after a rate check when the rate is known.
 *
 * @param {any} report
 * @param {{ date: string, storeUid: string, rates: Map<string, number>, balanceCode: string, mapping: Map<string, string> }} ctx
 * @returns {FlowLine[]}
 */
export function parseReport(report, ctx) {
  const headerStore = String(report?.header?.storeUid ?? '');
  if (headerStore && headerStore !== ctx.storeUid) throw new HttpError(400, `Flow Retail returned the report for store ${headerStore} instead of ${ctx.storeUid}.`);
  /** @type {Map<string, { p: any, n: number }>} */ const merged = new Map();
  for (const section of SECTIONS) {
    /** @type {Map<string, { p: any, n: number }>} */ const local = new Map();
    for (const p of Array.isArray(report?.[section]) ? report[section] : []) {
      const key = JSON.stringify([p?.account, p?.debetAmount, p?.creditAmount, p?.text, p?.vatCode, p?.date]);
      const hit = local.get(key);
      local.set(key, { p, n: (hit?.n ?? 0) + 1 });
    }
    for (const [key, hit] of local) {
      const prev = merged.get(key);
      if (!prev || hit.n > prev.n) merged.set(key, hit);
    }
  }
  /** @param {string} code */
  const noVat = (code) => code === '' || code === '0' || (ctx.balanceCode !== '' && code === ctx.balanceCode);
  /** @type {FlowLine[]} */ const lines = [];
  for (const { p, n } of merged.values()) {
    const signedMinor = Math.round(num(p.debetAmount)) - Math.round(num(p.creditAmount));
    if (signedMinor === 0) continue;
    const day = isoDate(p.date, '');
    if (day && day !== ctx.date) throw new HttpError(400, `Flow Retail returned a posting dated ${day} in the report for ${ctx.date}.`);
    const flowAccount = String(p.account ?? '').trim();
    const account = ctx.mapping.get(flowAccount) ?? flowAccount;
    if (!/^[0-9]{4}$/.test(account)) throw new HttpError(400, `Flow Retail posts ${formatMinor(Math.abs(signedMinor))} to account "${flowAccount || 'blank'}" (${String(p.text ?? '').trim() || 'no text'}). Map it to a four digit ReAI account, for example ${flowAccount || 'X'}=1570.`);
    const vatCode = String(p.vatCode ?? '').trim();
    const sales = /^3/.test(account) && !noVat(vatCode);
    for (let k = 0; k < n; k++) {
      lines.push({ account, flowAccount, text: String(p.text ?? '').trim().slice(0, 120) || 'Posting', signedMinor, vatCode: noVat(vatCode) ? '' : vatCode, ratePct: noVat(vatCode) ? null : (ctx.rates.get(vatCode) ?? null), kind: sales ? 'sales' : 'other' });
    }
  }
  const revenue = lines.filter((l) => l.kind === 'sales');
  const codes = [...new Set(revenue.map((l) => l.vatCode))];
  /** @type {Map<string, number>} */ const vatByCode = new Map();
  for (const v of lines.filter((l) => l.account.startsWith('27'))) {
    const code = v.vatCode || (codes.length === 1 ? String(codes[0]) : '');
    if (!code || !codes.includes(code)) throw new HttpError(400, `Flow Retail posts VAT on account ${v.account}${v.vatCode ? ` with VAT code ${v.vatCode}` : ''}, but no sales line has that VAT code. Check the VAT mapping in the Flow Retail accounting setup (margin scheme sales are not supported).`);
    vatByCode.set(code, (vatByCode.get(code) ?? 0) + v.signedMinor);
  }
  for (const [code, vatMinor] of vatByCode) {
    const group = revenue.filter((l) => l.vatCode === code);
    const base = group.reduce((t, l) => t + l.signedMinor, 0);
    const rate = ctx.rates.get(code);
    if (rate !== undefined && base !== 0) {
      const expected = (base * rate) / 100;
      if (Math.abs(vatMinor - expected) > Math.max(100, Math.abs(expected) * 0.01)) throw new HttpError(400, `Flow Retail posts ${formatMinor(Math.abs(vatMinor))} VAT on sales of ${formatMinor(Math.abs(base))} with VAT code ${code}, which does not match its ${rate}% rate. Check the VAT mapping in Flow Retail.`);
    }
    let left = vatMinor;
    group.forEach((l, i) => {
      const share = i === group.length - 1 || base === 0 ? left : Math.round((vatMinor * l.signedMinor) / base);
      left -= share;
      l.signedMinor += share;
    });
  }
  return lines.filter((l) => !l.account.startsWith('27') && l.signedMinor !== 0);
}

/**
 * VAT included in the sales lines, for display: known rates only.
 * @param {FlowLine[]} lines
 */
function includedVat(lines) {
  return lines.reduce((t, l) => (l.kind === 'sales' && l.ratePct ? t + Math.round((-l.signedMinor * l.ratePct) / (100 + l.ratePct)) : t), 0);
}

/**
 * Fetches the accounting reports for the chosen stores and days.
 * Docs: https://docs.flowretail.com/docs/developers/authentication.md (integration token as Bearer),
 * https://docs.flowretail.com/docs/integrations/erp.md (one accounting report per day after close; resolve the VAT
 * list and accounting configuration once per run), the OpenAPI spec https://api.flowretail.com/v2/spec:
 * GET /tenants/{tenantUid}/stores (storeOrganizationUid, pageNumber, pageSize), GET /vat (vatCountryCode),
 * GET /tenants/{tenantUid}/stores/{storeUid}/accountingConfigs/vatTypes and POST /tenants/{tenantUid}/reports/accounting
 * with { fromDate, toDate, organizationUid, storeUids }, and
 * https://docs.flowretail.com/docs/developers/quantity-and-price-representation.md (integers, two implied decimals).
 * @param {Record<string, string>} creds
 * @param {FetchLike} [fetchImpl]
 * @param {string} [today] Oslo day, for tests
 * @returns {Promise<FetchResult>}
 */
export async function fetchApi(creds, fetchImpl = fetch, today = osloToday()) {
  const token = (creds.token ?? '').trim();
  const tenantUid = (creds.tenantUid ?? '').trim();
  const organizationUid = (creds.organizationUid ?? '').trim();
  if (!token || !UID_RE.test(tenantUid)) throw new HttpError(400, 'Enter the Flow Retail integration token and tenant id.');
  if (organizationUid && !UID_RE.test(organizationUid)) throw new HttpError(400, 'Enter a valid Flow Retail organization id, or leave it blank.');
  const yesterday = addDays(today, -1);
  const from = isoDate(creds.fromDate, yesterday);
  const to = isoDate(creds.toDate, from);
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  if (to > today) throw new HttpError(400, `Choose days up to ${yesterday}. Flow Retail reports are booked after the store has closed.`);
  /** @type {string[]} */ const dates = [];
  for (let d = from; d <= to && dates.length <= MAX_DAYS; d = addDays(d, 1)) dates.push(d);
  if (dates.length > MAX_DAYS) throw new HttpError(400, `Choose at most ${MAX_DAYS} days at a time.`);
  const mapping = parseMapping(creds.mapping ?? '');
  const headers = { authorization: `Bearer ${token}` };
  const tenantPath = `${API}/tenants/${encodeURIComponent(tenantUid)}`;
  let flowCalls = 0;
  /** @param {string} url @param {RequestInit} [init] */
  const get = (url, init = {}) => {
    flowCalls += 1;
    return flowJson(url, { ...init, headers: { ...headers, ...(/** @type {Record<string, string>} */ (init.headers ?? {})) } }, fetchImpl);
  };

  const storeQuery = new URLSearchParams({ pageNumber: '1', pageSize: String(STORE_PAGE_SIZE) });
  if (organizationUid) storeQuery.set('storeOrganizationUid', organizationUid);
  const storeList = await get(`${tenantPath}/stores?${storeQuery}`);
  /** @type {any[]} */ const all = Array.isArray(storeList?.items) ? storeList.items : [];
  if (num(storeList?.paging?.totalCount) > all.length) throw new HttpError(400, `Flow Retail has more than ${all.length} stores. Enter the organization id.`);
  const active = all.filter((s) => s?.isActive !== false && typeof s?.storeUid === 'string');
  const wanted = (creds.stores ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  /** @type {any[]} */ const chosen = [];
  for (const w of wanted) {
    const lw = w.toLowerCase();
    const hit = active.filter((s) => s.storeUid === w || String(s.name ?? '').trim().toLowerCase() === lw || (s.externalId && String(s.externalId) === w));
    if (hit.length !== 1) throw new HttpError(400, hit.length ? `More than one active Flow Retail store matches "${w}". Use the store id.` : `No active Flow Retail store matches "${w}".`);
    if (!chosen.includes(hit[0])) chosen.push(hit[0]);
  }
  const stores = wanted.length ? chosen : active;
  if (stores.length === 0) throw new HttpError(400, organizationUid ? 'This Flow Retail organization has no active stores.' : 'Flow Retail returned no active stores.');
  const orgs = [...new Set(stores.map((s) => String(s.organizationUid ?? '')))];
  if (orgs.length !== 1 || !orgs[0]) throw new HttpError(400, `These stores belong to ${orgs.length} Flow Retail organizations. Enter the organization id that matches this ReAI company.`);
  const orgUid = /** @type {string} */ (orgs[0]);
  const needed = 2 + stores.length * (dates.length + 1);
  if (needed > MAX_FLOW_CALLS) throw new HttpError(400, `${stores.length} stores × ${dates.length} days needs ${needed} Flow Retail calls; one fetch allows ${MAX_FLOW_CALLS}. Choose fewer days or stores.`);

  // VAT list and VAT type mapping validate Flow's VAT codes. They are optional: a token without access to them
  // still books when the codes are ReAI output codes.
  const countries = [...new Set(stores.map((s) => String(s.countryCode ?? '')).filter(Boolean))];
  const vatQuery = new URLSearchParams({ pageNumber: '1', pageSize: '500' });
  if (countries.length === 1) vatQuery.set('vatCountryCode', String(countries[0]));
  /** @param {Promise<any>} p */
  const optional = (p) => p.catch((err) => {
    if (err instanceof HttpError && (err.status === 401 || err.status === 429)) throw err;
    return null;
  });
  const [vatList, vatTypes] = await Promise.all([
    optional(get(`${API}/vat?${vatQuery}`)),
    mapLimit(stores, FLOW_CONCURRENCY, (s) => optional(get(`${tenantPath}/stores/${encodeURIComponent(s.storeUid)}/accountingConfigs/vatTypes`))),
  ]);

  /** @type {Array<{ store: any, ctx: ReturnType<typeof vatContext>, date: string }>} */ const jobs = [];
  stores.forEach((store, i) => {
    const ctx = vatContext(vatList, vatTypes[i]);
    for (const date of dates) jobs.push({ store, ctx, date });
  });
  const days = await mapLimit(jobs, FLOW_CONCURRENCY, async ({ store, ctx, date }) => {
    /** @type {DayVoucher} */ const day = { storeUid: store.storeUid, storeName: String(store.name ?? store.storeUid).trim().slice(0, 80), organizationUid: orgUid, vatNumber: String(store.vatNumber ?? ''), date, status: 'ready', message: '', lines: [], debitMinor: 0, creditMinor: 0, vatMinor: 0 };
    try {
      const report = await get(`${tenantPath}/reports/accounting`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fromDate: date, toDate: date, organizationUid: orgUid, storeUids: [store.storeUid] }),
      });
      day.lines = parseReport(report, { date, storeUid: store.storeUid, rates: ctx.rates, balanceCode: ctx.balanceCode, mapping });
    } catch (err) {
      if (err instanceof HttpError && (err.status === 401 || err.status === 429)) throw err;
      return { ...day, status: /** @type {const} */ ('error'), message: err instanceof Error ? err.message : 'Failed.' };
    }
    day.debitMinor = day.lines.reduce((t, l) => t + Math.max(0, l.signedMinor), 0);
    day.creditMinor = day.lines.reduce((t, l) => t + Math.max(0, -l.signedMinor), 0);
    day.vatMinor = includedVat(day.lines);
    if (day.lines.length === 0) return { ...day, status: /** @type {const} */ ('empty'), message: 'No postings for this day.' };
    if (day.debitMinor !== day.creditMinor) return { ...day, status: /** @type {const} */ ('unbalanced'), message: `Debit and credit differ by ${formatMinor(Math.abs(day.debitMinor - day.creditMinor))}.` };
    if (date >= today) return { ...day, status: /** @type {const} */ ('open'), message: 'The day is not over in Oslo yet.' };
    return day;
  });
  return { days, flowCalls, vatInfo: vatList !== null };
}

/** @type {Record<DayVoucher['status'], { text: string, tone: 'success' | 'warn' | 'danger' | 'neutral' }>} */
const DAY_BADGE = {
  ready: { text: 'Ready', tone: 'success' },
  empty: { text: 'No sales', tone: 'neutral' },
  unbalanced: { text: 'Does not balance', tone: 'danger' },
  open: { text: 'Day not closed', tone: 'warn' },
  error: { text: 'Cannot book', tone: 'danger' },
};

/** @param {FlowLine} l */
function vatLabel(l) {
  if (l.kind !== 'sales') return 'None';
  return `Code ${l.vatCode}${l.ratePct !== null ? ` (${l.ratePct}%)` : ''}`;
}

/** @param {DayVoucher} d */
function renderLines(d) {
  return html`<details class="subtle-details"><summary>${d.storeName} · ${d.date}: ${d.lines.length} lines</summary>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Account</th><th>Posting</th><th>VAT</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
      <tbody>${d.lines.map((l) => html`<tr><td class="mono">${l.account}${l.flowAccount !== l.account ? ` (Flow ${l.flowAccount})` : ''}</td><td>${l.text}</td><td>${vatLabel(l)}</td><td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td></tr>`)}</tbody>
    </table></div>
  </details>`;
}

/** @param {FetchResult} r @param {boolean} isSample */
function renderPreview(r, isSample) {
  const ready = r.days.filter((d) => d.status === 'ready');
  const blocked = r.days.filter((d) => d.status === 'unbalanced' || d.status === 'error').length;
  const sales = ready.reduce((t, d) => t + d.lines.reduce((s, l) => s + (l.kind === 'sales' ? -l.signedMinor : 0), 0), 0);
  const stores = new Set(r.days.map((d) => d.storeUid)).size;
  const dates = new Set(r.days.map((d) => d.date)).size;
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} → REAI REVIEW VOUCHERS`,
    title: `${stores} ${stores === 1 ? 'store' : 'stores'} · ${dates} ${dates === 1 ? 'day' : 'days'}`,
    badge: blocked ? reaiBadge({ text: `${blocked} cannot be booked`, tone: 'danger' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length ? 'success' : 'neutral' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Vouchers ready', value: String(ready.length) })}
        ${reaiMetric({ label: 'Sales incl. VAT', value: `${formatMinor(sales)} NOK` })}
        ${reaiMetric({ label: 'Output VAT (split by ReAI)', value: ready.some((d) => d.lines.some((l) => l.kind === 'sales' && l.ratePct === null)) ? 'Rate not given' : `${formatMinor(ready.reduce((t, d) => t + d.vatMinor, 0))} NOK` })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Store</th><th>Date</th><th class="num">Debit</th><th class="num">Credit</th><th>Status</th></tr></thead>
        <tbody>${r.days.map((d) => html`<tr><td>${d.storeName}</td><td class="mono">${d.date}</td><td class="num">${d.debitMinor ? formatMinor(d.debitMinor) : ''}</td><td class="num">${d.creditMinor ? formatMinor(d.creditMinor) : ''}</td><td>${reaiBadge(DAY_BADGE[d.status])}${d.message ? html` <span class="muted-note">${d.message}</span>` : ''}</td></tr>`)}</tbody>
      </table></div>
      ${ready.map(renderLines)}
      <p class="muted-note">Each store and day becomes one review voucher with the accounts from Flow Retail. Sales are posted including VAT with the matching ReAI output VAT code, so ReAI splits base and VAT. ${r.vatInfo ? 'VAT codes were checked against the Flow Retail VAT list.' : 'The Flow Retail VAT list was not available to this token, so VAT codes must be ReAI output codes.'}${isSample ? '' : ` Used ${r.flowCalls} Flow Retail calls.`}</p>
      ${isSample
        ? reaiCallout({ tone: 'info', body: `Sample ${BRAND} reports loaded. Connect to ReAI and fetch real days above to book them.` })
        : ready.length
          ? html`<form id="${SLUG}-book-form" class="stack-sm confirm-box" hx-post="${BASE_PATH}/book" hx-include="#api-token,#api-tenantUid" hx-target="#${SLUG}-book" hx-swap="innerHTML">
              <input type="hidden" name="vouchersJson" value="${JSON.stringify(ready)}">
              <label class="check-row"><input type="checkbox" name="confirm" required> I checked these figures against the ${BRAND} accounting reports.</label>
              <div><button type="submit" class="button primary">Create ${ready.length} review ${ready.length === 1 ? 'voucher' : 'vouchers'} in ReAI</button></div>
              <p class="muted-note">Days already booked are skipped. Up to ${BOOK_BATCH} vouchers are created per click, each with the ${BRAND} report PDF attached.</p>
            </form><div id="${SLUG}-book" class="stack-sm"></div>`
          : reaiCallout({ tone: 'warn', body: 'Nothing to book for these days.' })}
    `,
  });
}

/**
 * Picks the ReAI output VAT code for a rate (VAT-inclusive amounts).
 * @param {VatCode[]} codes
 * @param {number} ratePct
 */
function outputVatCode(codes, ratePct) {
  const usable = codes.filter((c) => !c.reverseCharge && c.amountBasis === 'vat_inclusive' && Math.abs(c.rate - ratePct) < 0.001);
  const match = ratePct > 0
    ? usable.find((c) => c.vatType === 'output_vat')
    : (usable.find((c) => c.vatType === 'output_vat') ?? usable.find((c) => c.vatType === 'exempt') ?? usable.find((c) => c.vatType === 'outside_scope'));
  if (!match) throw new HttpError(400, `ReAI has no output VAT code for ${ratePct}% in this company.`);
  return match.code;
}

/**
 * ReAI VAT code for a Flow Retail sales line: Flow's code when it is a ReAI VAT-inclusive output code (and its
 * rate matches Flow's rate when known), otherwise the ReAI output code for Flow's rate.
 * @param {VatCode[]} codes
 * @param {FlowLine} l
 */
export function salesVatCode(codes, l) {
  const own = codes.find((c) => c.code === l.vatCode && !c.reverseCharge && c.amountBasis === 'vat_inclusive' && c.vatType !== 'input_vat');
  if (own) {
    if (l.ratePct !== null && Math.abs(own.rate - l.ratePct) > 0.001) throw new HttpError(400, `VAT code ${l.vatCode} is ${l.ratePct}% in ${BRAND} but ${own.rate}% in ReAI. Check the VAT types in the ${BRAND} accounting setup.`);
    return own.code;
  }
  if (l.ratePct !== null) return outputVatCode(codes, l.ratePct);
  throw new HttpError(400, `VAT code ${l.vatCode} from ${BRAND} is not a ReAI output VAT code, and its rate is unknown. Map the VAT types in ${BRAND} to the standard SAF-T codes.`);
}

/** @param {string} s */
function normalizeName(s) {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** @param {DayVoucher} v */
function marker(v) {
  return `${BRAND} ${v.storeName} ${v.date}`;
}

/**
 * Checks one voucher from the browser before any write.
 * @param {any} v
 * @param {string} today Oslo day
 * @returns {DayVoucher}
 */
function validVoucher(v, today) {
  if (!v || !UID_RE.test(String(v.storeUid)) || !UID_RE.test(String(v.organizationUid)) || !DAY_RE.test(String(v.date)) || !Array.isArray(v.lines) || v.lines.length === 0) throw new HttpError(400, 'The voucher data is incomplete. Fetch the days again.');
  if (String(v.date) >= today) throw new HttpError(400, `${v.date} is not over in Oslo yet.`);
  /** @type {FlowLine[]} */ const lines = v.lines.map((/** @type {any} */ l) => ({
    account: String(l.account), flowAccount: String(l.flowAccount ?? l.account), text: String(l.text ?? '').slice(0, 120), signedMinor: Math.round(Number(l.signedMinor)),
    vatCode: String(l.vatCode ?? ''), ratePct: l.ratePct === null || l.ratePct === undefined ? null : Number(l.ratePct), kind: l.kind === 'sales' ? 'sales' : 'other',
  }));
  if (!lines.every((l) => /^[0-9]{4}$/.test(l.account) && !l.account.startsWith('27') && Number.isSafeInteger(l.signedMinor)) || lines.reduce((t, l) => t + l.signedMinor, 0) !== 0) throw new HttpError(400, `The voucher for ${v.date} must balance to 0.00 on four digit accounts. Fetch the days again.`);
  return { storeUid: String(v.storeUid), storeName: String(v.storeName ?? v.storeUid).slice(0, 80), organizationUid: String(v.organizationUid), vatNumber: String(v.vatNumber ?? ''), date: String(v.date), status: 'ready', message: '', lines, debitMinor: 0, creditMinor: 0, vatMinor: 0 };
}

/**
 * Downloads the Flow Retail accounting report PDF for one store and day and attaches it to a ReAI voucher.
 * POST /tenants/{tenantUid}/reports/accounting/download with reportFormat PDF; `Accept: application/pdf` returns the
 * file itself, `application/json` a base64 `content` field (both documented).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {number} voucherId
 * @param {DayVoucher} v
 * @param {{ token: string, tenantUid: string }} flow
 * @param {FetchLike} fetchImpl
 */
async function attachReport(env, auth, voucherId, v, flow, fetchImpl) {
  const res = await flowCall(`${API}/tenants/${encodeURIComponent(flow.tenantUid)}/reports/accounting/download`, {
    method: 'POST',
    headers: { authorization: `Bearer ${flow.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ fromDate: v.date, toDate: v.date, organizationUid: v.organizationUid, storeUids: [v.storeUid], reportFormat: 'PDF' }),
  }, fetchImpl, 'application/pdf');
  /** @type {Uint8Array<ArrayBuffer>} */ let bytes;
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    const j = /** @type {{ content?: unknown }} */ (await res.json());
    const bin = atob(String(j.content ?? ''));
    bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } else {
    bytes = new Uint8Array(await res.arrayBuffer());
  }
  if (bytes.byteLength < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new HttpError(502, `${BRAND} did not return a PDF report.`);
  if (bytes.byteLength > 15_000_000) throw new HttpError(400, `The ${BRAND} report PDF is larger than 15 MB.`);
  const name = `flow-retail-${v.storeName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'store'}-${v.date}.pdf`;
  const form = new FormData();
  form.set('file', new File([bytes], name, { type: 'application/pdf' }));
  await reaiRequest(env, `/api/vouchers/${voucherId}/pdf`, { ...auth, method: 'POST', form });
}

/**
 * Books ready days as ReAI review vouchers: duplicates are skipped, at most BOOK_BATCH writes per call.
 * ReAI: GET /api/vat-codes, /api/departments, /api/company-settings, /api/chart-of-accounts/accounts,
 * /api/company-banks (only with bank accounts), /api/vouchers (duplicates), POST /api/manual-vouchers and
 * POST /api/vouchers/{id}/pdf.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData} session
 * @param {DayVoucher[]} vouchers
 * @param {{ token: string, tenantUid: string } | null} flow Flow credentials for the report PDFs, or null to skip them
 * @param {FetchLike} [fetchImpl]
 * @returns {Promise<BookStatus[]>}
 */
export async function bookVouchers(env, session, vouchers, flow, fetchImpl = fetch) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const company = session.tenants.find((t) => t.id === session.tenantId);
  if (company && company.currencyCode !== 'NOK') throw new HttpError(400, `${BRAND} reports in Norway are in NOK, but this ReAI company uses ${company.currencyCode}.`);
  const from = vouchers.reduce((m, v) => (v.date < m ? v.date : m), '9999-12-31');
  const to = vouchers.reduce((m, v) => (v.date > m ? v.date : m), '0000-01-01');
  const accounts = [...new Set(vouchers.flatMap((v) => v.lines.map((l) => l.account)))];
  if (accounts.length > 40) throw new HttpError(400, 'These days use more than 40 accounts. Book fewer days at a time.');
  /** @param {string[]} list */
  const chartLookup = (list) => {
    const qs = new URLSearchParams(list.map((a) => ['accountNumberPrefix', a]));
    qs.set('limit', String(CHART_LIMIT));
    return /** @type {Promise<ChartRow[]>} */ (reaiRequest(env, `/api/chart-of-accounts/accounts?${qs}`, auth));
  };
  /** @type {string[][]} */ const batches = [];
  for (let i = 0; i < accounts.length; i += 10) batches.push(accounts.slice(i, i + 10));
  /** Optional lookups: a missing permission must not block booking. @template T @param {Promise<T>} p @param {T} fallback */
  const optional = (p, fallback) => p.catch((err) => {
    if (err instanceof HttpError && err.status === 401) throw err;
    return fallback;
  });
  const [vatCodes, departments, settings, existing, ...chartBatches] = await Promise.all([
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', auth)),
    optional(/** @type {Promise<Array<{ id: number, name: string, archived: boolean }>>} */ (reaiRequest(env, '/api/departments', auth)), []),
    optional(/** @type {Promise<import('../../lib/types.d.ts').CompanySettings | null>} */ (reaiRequest(env, '/api/company-settings', auth)), null),
    /** @type {Promise<Array<{ id: number, number: string, description?: string | null, attachments?: unknown[] }>>} */ (reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: from, endDate: to, voucherType: 'manual' }, maxPages: 3 })),
    ...batches.map(chartLookup),
  ]);
  const chart = chartBatches.flat();
  // A capped batch can be crowded out by subledger entries (customers under 1500); look those accounts up alone.
  const crowded = batches.flatMap((b, i) => ((chartBatches[i]?.length ?? 0) >= CHART_LIMIT ? b.filter((a) => !chart.some((r) => r.accountNumber === a)) : []));
  if (crowded.length > 3) throw new HttpError(400, 'ReAI returned too many subledger accounts to check these accounts. Book fewer days at a time.');
  for (const a of crowded) chart.push(...await chartLookup([a]));
  /** @type {Map<string, string>} */ const accountProblems = new Map();
  /** @type {Set<string>} */ const bankAccounts = new Set();
  for (const a of accounts) {
    const rows = chart.filter((r) => r.accountNumber === a);
    const ledger = rows.find((r) => r.subsidiaryLedger)?.subsidiaryLedger;
    if (rows.length === 0 || rows.every((r) => r.restrictedToSystemUsage)) accountProblems.set(a, `Account ${a} is missing or reserved in ReAI. Add it to the chart of accounts or map it to another account.`);
    else if (ledger && ledger.type !== 'bank') accountProblems.set(a, `Account ${a} needs a ${ledger.type} in ReAI. Map it to a plain account, for example ${a}=1570.`);
    else if (ledger) bankAccounts.add(a);
  }
  /** @type {Map<string, number>} */ const bankIds = new Map();
  if (bankAccounts.size) {
    const banks = /** @type {import('../../lib/types.d.ts').CompanyBank[]} */ (await reaiRequest(env, '/api/company-banks', auth));
    for (const a of bankAccounts) {
      const hit = banks.filter((b) => b.ledgerAccountNumber === a && !b.archived && b.currencyCode === 'NOK');
      if (hit.length === 1 && hit[0]) bankIds.set(a, hit[0].id);
      else accountProblems.set(a, `Account ${a} must match exactly one active NOK bank account in ReAI.`);
    }
  }
  const companyOrg = extractNorwegianOrg(String(settings?.company?.organizationNumber ?? ''));

  /** @type {BookStatus[]} */ const out = [];
  /** @type {Array<{ status: BookStatus, id: number }>} */ const missingPdf = [];
  let writes = 0;
  for (const v of vouchers) {
    const dup = existing.find((x) => typeof x.description === 'string' && (x.description.startsWith(marker(v)) || x.description.includes(`${v.date} (${v.storeUid})`)));
    if (dup) {
      /** @type {BookStatus} */ const status = { v, state: 'exists', id: dup.id, number: dup.number, note: 'Already booked.' };
      if (Array.isArray(dup.attachments) && dup.attachments.length === 0) missingPdf.push({ status, id: dup.id });
      out.push(status);
      continue;
    }
    if (writes >= BOOK_BATCH) {
      out.push({ v, state: 'queued', note: 'Waiting for the next batch.' });
      continue;
    }
    try {
      const storeOrg = extractNorwegianOrg(v.vatNumber);
      if (storeOrg && companyOrg && storeOrg !== companyOrg) throw new HttpError(400, `The store's organization number ${storeOrg} differs from the ReAI company (${companyOrg}).`);
      for (const l of v.lines) {
        const problem = accountProblems.get(l.account);
        if (problem) throw new HttpError(400, problem);
      }
      const dept = departments.filter((d) => !d.archived && normalizeName(d.name) === normalizeName(v.storeName));
      const department = dept.length === 1 ? dept[0] : undefined;
      const postings = pairVoucherRows(v.lines.map((l) => {
        const bankId = bankIds.get(l.account);
        return {
          accountNumber: l.account,
          postingDate: v.date,
          currencyCode: 'NOK',
          amount: Number((l.signedMinor / 100).toFixed(2)),
          vatCode: l.kind === 'sales' ? salesVatCode(vatCodes, l) : '0',
          description: `${BRAND} ${v.storeName} · ${l.text}`.slice(0, 200),
          ...(department ? { departmentId: department.id } : {}),
          ...(bankId !== undefined ? { companyBankId: bankId } : {}),
        };
      }));
      writes += 1;
      const created = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        ...auth,
        method: 'POST',
        body: {
          date: v.date,
          description: `${marker(v)} (${v.storeUid})`.slice(0, 200),
          reviewReason: `${BRAND} accounting report for ${v.storeName} on ${v.date}, imported via apps.reai.no. Check it against the ${BRAND} report.`,
          postings,
        },
      }));
      /** @type {BookStatus} */ const status = { v, state: 'booked', id: created.id, number: created.number, note: department ? `Department ${department.name}.` : '' };
      if (flow) {
        try {
          await attachReport(env, auth, created.id, v, flow, fetchImpl);
          status.note = `${status.note} Report PDF attached.`.trim();
        } catch (err) {
          if (err instanceof HttpError && err.status === 401) throw err;
          status.note = `${status.note} The report PDF was not attached: ${err instanceof Error ? err.message : 'failed'}`.trim();
        }
      } else {
        status.note = `${status.note} Attach the ${BRAND} report in ReAI.`.trim();
      }
      out.push(status);
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) throw err;
      out.push({ v, state: 'error', note: err instanceof Error ? err.message : 'Failed.' });
    }
  }
  // Vouchers booked earlier without a file get the report PDF with the batch's spare writes, after new days.
  if (flow) {
    for (const { status, id } of missingPdf) {
      if (writes >= BOOK_BATCH) break;
      writes += 1;
      try {
        await attachReport(env, auth, id, status.v, flow, fetchImpl);
        status.note = `Already booked. Attached the ${BRAND} report PDF.`;
      } catch (err) {
        if (err instanceof HttpError && err.status === 401) throw err;
        status.note = `Already booked. The report PDF was not attached: ${err instanceof Error ? err.message : 'failed'}`;
      }
    }
  }
  return out;
}

/** @type {Record<BookStatus['state'], { text: string, tone: 'success' | 'warn' | 'danger' | 'neutral' }>} */
const BOOK_BADGE = {
  booked: { text: 'Booked', tone: 'success' },
  exists: { text: 'Already booked', tone: 'neutral' },
  queued: { text: 'Next batch', tone: 'warn' },
  error: { text: 'Not booked', tone: 'danger' },
};

/** @param {BookStatus[]} statuses @param {import('../../lib/types.d.ts').Env} env @param {number} tenantId */
function renderBooked(statuses, env, tenantId) {
  const booked = statuses.filter((s) => s.state === 'booked').length;
  const queued = statuses.filter((s) => s.state === 'queued').length;
  const failed = statuses.filter((s) => s.state === 'error').length;
  const origin = reaiOrigin(env);
  return html`
    ${reaiCallout({ tone: failed ? 'warn' : 'success', title: `Created ${booked} review ${booked === 1 ? 'voucher' : 'vouchers'}`, body: `${statuses.filter((s) => s.state === 'exists').length} already booked, ${failed} not booked${queued ? `, ${queued} waiting for the next batch` : ''}.` })}
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Store</th><th>Date</th><th>Status</th><th>Voucher</th><th>Note</th></tr></thead>
      <tbody>${statuses.map((s) => html`<tr><td>${s.v.storeName}</td><td class="mono">${s.v.date}</td><td>${reaiBadge(BOOK_BADGE[s.state])}</td><td>${s.id ? html`<a href="${origin}/voucher/${s.id}?tenantId=${tenantId}" target="_blank" rel="noopener">${s.number} ↗</a>` : ''}</td><td>${s.note}</td></tr>`)}</tbody>
    </table></div>
    ${queued ? html`<div><button type="button" class="button primary" hx-post="${BASE_PATH}/book" hx-include="#${SLUG}-book-form,#api-token,#api-tenantUid" hx-target="#${SLUG}-book" hx-swap="innerHTML">Book the next ${Math.min(queued, BOOK_BATCH)} ${queued === 1 ? 'day' : 'days'}</button></div>` : ''}
  `;
}

/**
 * Sample accounting reports shaped like AccountingReportResponseSchema in the Flow Retail OpenAPI spec.
 * @param {string} date
 * @param {number} cash
 * @param {number} card
 * @param {number} vipps
 */
function sampleReport(date, cash, card, vipps) {
  const gross = cash + card + vipps;
  const net = Math.round(gross / 1.25);
  const p = (/** @type {string} */ account, /** @type {string} */ text, /** @type {string} */ vatCode, /** @type {number} */ debetAmount, /** @type {number} */ creditAmount) => ({ date, account, vatCode, text, debetAmount, creditAmount });
  return {
    header: { storeUid: 'sample-store', fromDate: date, toDate: date },
    printDate: date, tenantName: 'Butikk Eksempel AS', organizationName: 'Butikk Eksempel AS', storeNames: ['Butikk Eksempel'],
    asset: [p('1900', 'Kontant', '0', cash, 0), p('1580', 'Bankterminal', '0', card, 0), p('1580', 'Vipps', '0', vipps, 0)],
    debet: [],
    credit: [p('3000', 'Varesalg 25 %', '3', 0, net), p('2700', 'Utgående MVA 25 %', '3', 0, gross - net)],
    ledger: [],
    totals: { totalDebet: gross, totalAsset: gross, totalCredit: gross, totalLedger: 0, totalCreditAndAsset: gross * 2 },
  };
}

/** @returns {FetchResult} */
function sampleResult() {
  const ctx = { storeUid: 'sample-store', rates: new Map([['3', 25]]), balanceCode: '0', mapping: new Map() };
  /** @type {Array<[string, ReturnType<typeof sampleReport> | null]>} */ const reports = [
    ['2026-11-23', sampleReport('2026-11-23', 246000, 3518000, 640500)],
    ['2026-11-24', sampleReport('2026-11-24', 182000, 2954000, 410000)],
    ['2026-11-25', null],
  ];
  return {
    days: reports.map(([date, report]) => {
      const lines = report ? parseReport(report, { ...ctx, date }) : [];
      const debitMinor = lines.reduce((t, l) => t + Math.max(0, l.signedMinor), 0);
      return { storeUid: 'sample-store', storeName: 'Butikk Eksempel', organizationUid: 'sample-org', vatNumber: '', date, status: lines.length ? 'ready' : 'empty', message: lines.length ? '' : 'No postings for this day.', lines, debitMinor, creditMinor: debitMinor, vatMinor: includedVat(lines) };
    }),
    flowCalls: 0,
    vatInfo: true,
  };
}

/**
 * Handles /app/flow-retail/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE_PATH && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE_PATH}/`, request.url), 301);
  if (pathname === `${BASE_PATH}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const yesterday = addDays(osloToday(), -1);
    /** @type {import('../../lib/api-http.js').ApiFieldSpec[]} */
    const fields = [
      { name: 'token', label: 'Integration token', type: 'password' },
      { name: 'tenantUid', label: 'Tenant id (client in Flow Retail Admin)' },
      { name: 'organizationUid', label: 'Organization id (optional with one organization)', required: false },
      { name: 'stores', label: 'Stores (optional: names or ids, comma separated)', required: false },
      { name: 'fromDate', label: 'From date', type: 'date', defaultValue: yesterday },
      { name: 'toDate', label: 'To date', type: 'date', defaultValue: yesterday },
    ];
    const mappingField = html`<div class="field"><label for="${SLUG}-mapping">Account mapping, Flow=ReAI (optional, one per line)</label><textarea id="${SLUG}-mapping" name="mapping" rows="2" placeholder="1500=1570"></textarea></div>`;
    const body = html`
      <section class="app-intro"><p class="eyebrow">${EYEBROW}</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${renderApiFetchCard({ basePath: BASE_PATH, targetId: `${SLUG}-output`, brand: BRAND, hint: API_HINT, fields, extraFields: mappingField, sampleAction: true })}
        <div id="${SLUG}-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${BASE_PATH}/`, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview(sampleResult(), true));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      return htmlResponse(renderPreview(await fetchApi(creds), false));
    }
    if (pathname === `${BASE_PATH}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm the verification checkbox first.');
      /** @type {unknown} */ let parsed;
      try {
        parsed = JSON.parse(String(form.get('vouchersJson') ?? '[]'));
      } catch {
        throw new HttpError(400, 'The voucher data is damaged. Fetch the days again.');
      }
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_FLOW_CALLS) throw new HttpError(400, 'Nothing to book. Fetch the days again.');
      const today = osloToday();
      const vouchers = parsed.map((v) => validVoucher(v, today));
      const token = String(form.get('token') ?? '').trim();
      const tenantUid = String(form.get('tenantUid') ?? '').trim();
      const flow = token && UID_RE.test(tenantUid) ? { token, tenantUid } : null;
      return htmlResponse(renderBooked(await bookVouchers(env, session, vouchers, flow), env, session.tenantId));
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
