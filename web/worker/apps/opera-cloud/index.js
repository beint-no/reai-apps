// @ts-check
import { pairVoucherRows } from '../../lib/voucher-rows.js';
import { fetchJson, isoDate } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/**
 * @typedef {{ gateway: string, appKey: string, token: string, hotelId: string }} Conn
 * @typedef {{ kind: 'revenue' | 'payment' | 'ledger', code: string, label: string, account: string, ratePct: number | null, signedMinor: number }} Line
 * @typedef {{ date: string, hotelId: string, currency: string, postings: number, lines: Line[], problems: string[] }} DayVoucher
 * @typedef {{ code: string, rate: number, vatType: string, amountBasis: string, reverseCharge: boolean }} VatCode
 */

const SLUG = 'opera-cloud';
const BRAND = 'OPERA Cloud';
const BASE_PATH = `/app/${SLUG}`;
const TITLE = 'OPERA Cloud Daily Revenue to ReAI';
const LEAD = 'Read one business date of OPERA Cloud financial postings with net and VAT breakdown and book one balanced ReAI review voucher: revenue per transaction code and VAT rate, payments per payment code and the change in the guest ledger.';
const RATES = [25, 15, 12, 0];
const DEFAULT_REVENUE = /** @type {Record<string, string>} */ ({ 25: '3000', 15: '3010', 12: '3020', 0: '3100' });
const DEFAULT_PAYMENT = '1580';
const DEFAULT_LEDGER = '1570';

/** @type {DayVoucher} */
const SAMPLE = {
  date: '2026-11-20', hotelId: 'SOLHTL', currency: 'NOK', postings: 214,
  lines: [
    { kind: 'revenue', code: '1000', label: 'Accommodation', account: '3020', ratePct: 12, signedMinor: -18480000 },
    { kind: 'revenue', code: '2000', label: 'Food', account: '3000', ratePct: 25, signedMinor: -4125000 },
    { kind: 'revenue', code: '2100', label: 'Beverage', account: '3000', ratePct: 25, signedMinor: -1987500 },
    { kind: 'payment', code: '9004', label: 'Visa', account: '1580', ratePct: null, signedMinor: 15870000 },
    { kind: 'payment', code: '9000', label: 'Cash', account: '1900', ratePct: null, signedMinor: 125000 },
    { kind: 'ledger', code: '', label: 'Change in guest and AR ledger', account: '1570', ratePct: null, signedMinor: 8597500 },
  ],
  problems: [],
};

/** @param {unknown} v */
const minor = (v) => Math.round(Number(v ?? 0) * 100);

/**
 * Validates the OHIP gateway URL from the Welcome email / Developer Portal environment card (Oracle Cloud hosts only).
 * @param {string} raw
 */
function gatewayUrl(raw) {
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'Enter the OHIP gateway URL from the Developer Portal environment card.');
  }
  if (u.protocol !== 'https:' || !/(^|\.)oraclecloud\.com$|(^|\.)oracle\.com$/i.test(u.hostname)) throw new HttpError(400, 'The gateway URL must be an https Oracle Cloud address.');
  return u.origin;
}

/**
 * Parses "CODE=ACCOUNT" lines (one per line or comma separated) into a map.
 * @param {string} raw
 */
export function parseMapping(raw) {
  /** @type {Record<string, string>} */ const map = {};
  for (const part of raw.split(/[\n,;]+/)) {
    const m = part.trim().match(/^([A-Za-z0-9_-]{1,20})\s*[=:]\s*([0-9]{4})$/);
    if (m && m[1] && m[2]) map[m[1].toUpperCase()] = m[2];
    else if (part.trim()) throw new HttpError(400, `Cannot read the mapping "${part.trim()}". Use transaction code=account, for example 1000=3020.`);
  }
  return map;
}

/**
 * OAuth token for an OCIM (client credentials) environment.
 * Spec: https://github.com/oracle/hospitality-api-docs/blob/main/rest-api-specs/security/v1/publishedoauth.json
 * (POST /oauth/v1/tokens, Basic client_id:client_secret, x-app-key, enterpriseId header, grant_type=client_credentials, scope).
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<Conn>}
 */
async function login(creds, fetchImpl) {
  const gateway = gatewayUrl(creds.gateway ?? '');
  const clientId = (creds.clientId ?? '').trim();
  const clientSecret = (creds.clientSecret ?? '').trim();
  const appKey = (creds.appKey ?? '').trim();
  const enterpriseId = (creds.enterpriseId ?? '').trim();
  const scope = (creds.scope ?? '').trim();
  const hotelId = (creds.hotelId ?? '').trim().toUpperCase();
  if (!clientId || !clientSecret || !appKey || !enterpriseId || !scope) throw new HttpError(400, 'Enter the client ID, client secret, enterprise ID and scope from the environment card, and the application key.');
  if (!/^[A-Z0-9_-]{1,20}$/.test(hotelId)) throw new HttpError(400, 'Enter the OPERA Cloud hotel ID (the property code, not the chain).');
  const res = await fetchJson(`${gateway}/oauth/v1/tokens`, {
    method: 'POST',
    headers: { authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'x-app-key': appKey, enterpriseId, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope }).toString(),
  }, BRAND, fetchImpl);
  const token = typeof res?.access_token === 'string' ? res.access_token : '';
  if (!token) throw new HttpError(400, 'OHIP did not return an access token. Check the credentials on the environment card.');
  return { gateway, appKey, token, hotelId };
}

/** @param {Conn} c */
function headers(c) {
  return { authorization: `Bearer ${c.token}`, 'x-app-key': c.appKey, 'x-hotelid': c.hotelId, accept: 'application/json' };
}

/**
 * Starts the asynchronous financial postings job for one business date and returns its status id.
 * Spec: https://github.com/oracle/hospitality-api-docs/blob/main/rest-api-specs/property/v1/cshasync.json
 * (POST /csh/async/v1/hotels/{hotelId}/financialPostingsNetVat, 202 with Location of the status resource).
 * @param {Conn} c
 * @param {string} date
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function startJob(c, date, fetchImpl) {
  const res = await fetchImpl(`${c.gateway}/csh/async/v1/hotels/${encodeURIComponent(c.hotelId)}/financialPostingsNetVat`, {
    method: 'POST',
    headers: { ...headers(c), 'content-type': 'application/json' },
    body: JSON.stringify({ hotelId: c.hotelId, timeSpan: { startDate: date, endDate: date } }),
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403) throw new HttpError(400, 'OHIP rejected the request. Check that the application is subscribed to the Cashiering Async API and that the hotel ID is right.');
  if (res.status !== 202) throw new HttpError(400, `OHIP returned HTTP ${res.status} when starting the job.`);
  const location = res.headers.get('location') ?? '';
  const statusId = location.split('?')[0]?.split('/').filter(Boolean).pop() ?? '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(statusId)) throw new HttpError(400, 'OHIP did not return a job status location.');
  return statusId;
}

/**
 * Checks the job (HEAD: 200 Processing with Cache-Control max-age, 201 Completed) and, when complete, reads the result
 * (GET /csh/async/v1/hotels/{hotelId}/financialPostingsNetVat/{statusId}; 204 means no postings).
 * @param {Conn} c
 * @param {string} statusId
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<{ ready: false, waitSeconds: number } | { ready: true, postings: any[] }>}
 */
async function readJob(c, statusId, fetchImpl) {
  const url = `${c.gateway}/csh/async/v1/hotels/${encodeURIComponent(c.hotelId)}/financialPostingsNetVat/${encodeURIComponent(statusId)}`;
  const head = await fetchImpl(url, { method: 'HEAD', headers: headers(c), redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (head.status === 200) {
    if ((head.headers.get('status') ?? '').toLowerCase() === 'invalid') throw new HttpError(400, 'OHIP reports the job as invalid. Start again.');
    const wait = Number((head.headers.get('cache-control') ?? '').match(/max-age=([0-9]+)/)?.[1] ?? 10);
    return { ready: false, waitSeconds: Math.min(Math.max(wait, 1), 120) };
  }
  if (head.status !== 201) throw new HttpError(400, `OHIP returned HTTP ${head.status} for the job status.`);
  const res = await fetchImpl(url, { headers: headers(c), redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (res.status === 204) return { ready: true, postings: [] };
  if (!res.ok) throw new HttpError(400, `OHIP returned HTTP ${res.status} for the job result.`);
  const body = /** @type {any} */ (await res.json());
  if (body?.hasMore) throw new HttpError(400, 'OHIP returned only part of the postings for this date. Book the day by hand and report it to us.');
  return { ready: true, postings: Array.isArray(body?.financialPostings) ? body.financialPostings : [] };
}

/**
 * Builds the day voucher from financialPostingsNetVatType entries.
 * Guest ledger effect of a posting = debitAmount − creditAmount (charges debit the guest, payments credit it); when both
 * are missing, revenue uses postingBreakdown.grossAmount and payments use −postedAmount. Revenue and wrapper postings
 * credit sales gross at the VAT rate that taxes / net gives; payments debit the payment code's account; the rest goes to
 * the guest and AR ledger account.
 * @param {any[]} postings
 * @param {{ date: string, hotelId: string, mapping: Record<string, string>, ledgerAccount: string }} opts
 * @returns {DayVoucher}
 */
export function buildVoucher(postings, opts) {
  /** @type {Map<string, Line>} */ const groups = new Map();
  /** @type {string[]} */ const problems = [];
  const currencies = new Set();
  for (const fp of postings) {
    const p = fp?.posting ?? {};
    const type = String(p?.transactionType ?? '');
    const code = String(p?.transactionCode ?? '').trim().toUpperCase();
    const label = String(p?.transactionDescription ?? code).trim() || code;
    const cur = String(p?.postedAmount?.currencyCode ?? p?.debitAmount?.currencyCode ?? p?.creditAmount?.currencyCode ?? '').toUpperCase();
    if (cur) currencies.add(cur);
    const hasDc = p?.debitAmount?.amount !== undefined || p?.creditAmount?.amount !== undefined;
    if (type === 'Payment') {
      const ledger = hasDc ? minor(p?.debitAmount?.amount) - minor(p?.creditAmount?.amount) : -minor(p?.postedAmount?.amount);
      if (ledger === 0) continue;
      const key = `P|${code}`;
      const g = groups.get(key) ?? { kind: /** @type {const} */ ('payment'), code, label, account: opts.mapping[code] ?? DEFAULT_PAYMENT, ratePct: null, signedMinor: 0 };
      g.signedMinor += -ledger;
      groups.set(key, g);
      continue;
    }
    if (type !== 'Revenue' && type !== 'Wrapper') {
      problems.push(`Posting ${String(p?.transactionNo ?? '')} has unknown type "${type}"`);
      continue;
    }
    const b = fp?.postingBreakdown ?? {};
    const net = minor(b?.netAmount?.amount);
    const tax = (Array.isArray(b?.taxes) ? b.taxes : []).reduce((/** @type {number} */ s, /** @type {any} */ t) => s + minor(t?.amount?.amount), 0);
    const gross = minor(b?.grossAmount?.amount) || net + tax;
    const ledger = hasDc ? minor(p?.debitAmount?.amount) - minor(p?.creditAmount?.amount) : gross;
    if (ledger === 0) continue;
    if (Math.abs(Math.abs(ledger) - Math.abs(gross)) > 1) problems.push(`Posting ${String(p?.transactionNo ?? '')} (${label}): breakdown does not match the posted amount`);
    const rate = tax === 0 ? 0 : RATES.find((r) => r > 0 && Math.abs(Math.round((Math.abs(net) * r) / 100) - Math.abs(tax)) <= 1);
    if (rate === undefined) {
      problems.push(`Posting ${String(p?.transactionNo ?? '')} (${label}): VAT ${formatMinor(tax)} on ${formatMinor(net)} is not a Norwegian rate`);
      continue;
    }
    const key = `R|${code}|${rate}`;
    const g = groups.get(key) ?? { kind: /** @type {const} */ ('revenue'), code, label, account: opts.mapping[code] ?? DEFAULT_REVENUE[String(rate)] ?? '3000', ratePct: rate, signedMinor: 0 };
    g.signedMinor += -ledger;
    groups.set(key, g);
  }
  if (currencies.size > 1) problems.push(`Postings in several currencies: ${[...currencies].join(', ')}`);
  const lines = [...groups.values()].filter((l) => l.signedMinor !== 0).sort((a, b) => a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code));
  const rest = -lines.reduce((s, l) => s + l.signedMinor, 0);
  if (rest !== 0) lines.push({ kind: 'ledger', code: '', label: 'Change in guest and AR ledger', account: opts.ledgerAccount, ratePct: null, signedMinor: rest });
  return { date: opts.date, hotelId: opts.hotelId, currency: [...currencies][0] ?? 'NOK', postings: postings.length, lines, problems };
}

/** @param {DayVoucher} v @param {boolean} isSample */
function renderPreview(v, isSample) {
  const debit = v.lines.filter((l) => l.signedMinor > 0).reduce((s, l) => s + l.signedMinor, 0);
  const revenue = -v.lines.filter((l) => l.kind === 'revenue').reduce((s, l) => s + l.signedMinor, 0);
  const ok = v.problems.length === 0 && debit > 0;
  return reaiCard({
    eyebrow: 'OPERA CLOUD → REAI REVIEW VOUCHER',
    title: `${v.hotelId} · ${v.date}`,
    badge: isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : ok ? reaiBadge({ text: 'Balanced', tone: 'success' }) : reaiBadge({ text: `${v.problems.length} to check`, tone: 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Postings read', value: String(v.postings) })}
        ${reaiMetric({ label: 'Revenue incl. VAT', value: `${formatMinor(revenue)} ${v.currency}` })}
        ${reaiMetric({ label: 'Guest and AR ledger change', value: `${formatMinor(v.lines.find((l) => l.kind === 'ledger')?.signedMinor ?? 0)} ${v.currency}` })}
      </div>
      ${v.problems.length ? reaiCallout({ tone: 'warn', title: 'Not booked', body: html`<ul>${v.problems.slice(0, 20).map((p) => html`<li>${p}</li>`)}</ul>` }) : ''}
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Account</th><th>Code</th><th>Posting</th><th>VAT</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
        <tbody>${v.lines.map((l) => html`<tr><td class="mono">${l.account}</td><td class="mono">${l.code}</td><td>${l.label}</td><td>${l.ratePct === null ? 'None' : `${l.ratePct} %`}</td><td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td></tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Revenue is posted including VAT with the ReAI output VAT code for the rate, so ReAI splits base and VAT. Payments go to the account mapped for the payment code (default 1580). The difference is the change in the guest and AR ledger for the day.</p>
      ${ok && !isSample
        ? html`<form class="stack-sm confirm-box" hx-post="${BASE_PATH}/book" hx-target="#${SLUG}-book" hx-swap="innerHTML">
            <input type="hidden" name="voucherJson" value="${JSON.stringify(v)}">
            <label class="check-row"><input type="checkbox" name="confirm" required> I checked these figures against the OPERA Cloud trial balance or financial transactions report for the day.</label>
            <div><button type="submit" class="button primary">Create review voucher in ReAI</button></div>
          </form><div id="${SLUG}-book" class="stack-sm"></div>`
        : isSample ? reaiCallout({ tone: 'info', body: 'Sample OPERA Cloud day loaded. Connect to ReAI and fetch a real business date above.' }) : ''}
    `,
  });
}

/** @param {{ conn: Conn, statusId: string, date: string, mapping: string, ledgerAccount: string, waitSeconds: number }} s */
function renderPending(s) {
  return reaiCard({
    eyebrow: 'OPERA CLOUD JOB',
    title: 'OPERA Cloud is preparing the postings',
    badge: reaiBadge({ text: 'Processing', tone: 'accent' }),
    body: html`<p class="muted-note">OHIP asks to wait about ${s.waitSeconds} seconds before checking again.</p>
      <form hx-post="${BASE_PATH}/check" hx-target="#${SLUG}-output" hx-swap="innerHTML">
        <input type="hidden" name="gateway" value="${s.conn.gateway}"><input type="hidden" name="appKey" value="${s.conn.appKey}">
        <input type="hidden" name="token" value="${s.conn.token}"><input type="hidden" name="hotelId" value="${s.conn.hotelId}">
        <input type="hidden" name="statusId" value="${s.statusId}"><input type="hidden" name="date" value="${s.date}">
        <input type="hidden" name="mapping" value="${s.mapping}"><input type="hidden" name="ledgerAccount" value="${s.ledgerAccount}">
        <button type="submit" class="button primary">Check again</button>
      </form>`,
  });
}

/**
 * Starts the job and checks it once.
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const date = isoDate(creds.date);
  const conn = await login(creds, fetchImpl);
  const statusId = await startJob(conn, date, fetchImpl);
  return { conn, statusId, date, result: await readJob(conn, statusId, fetchImpl) };
}

/** @param {Record<string, string>} f */
function ledgerAccountOf(f) {
  const a = (f.ledgerAccount ?? '').trim() || DEFAULT_LEDGER;
  if (!/^1[0-9]{3}$/.test(a)) throw new HttpError(400, 'The guest and AR ledger account must be a 1xxx account.');
  return a;
}

/**
 * Handles /app/opera-cloud/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE_PATH && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE_PATH}/`, request.url), 301);
  if (pathname === `${BASE_PATH}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const body = html`
      <section class="app-intro"><p class="eyebrow">HOTEL PMS</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE OHIP CASHIERING ASYNC API',
          title: 'Fetch a business date',
          body: html`<p class="muted-note">Requires OPERA Cloud Foundation with the chain onboarded to OHIP. In the OHIP Developer Portal (role DEVELOPERPORTALACCESS), open the Environments tab and copy the gateway URL, client ID, client secret, enterprise ID and scope, and register an application subscribed to the Cashiering Async API to get the application key. Credentials are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-api" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="op-gw">Gateway URL</label><input id="op-gw" name="gateway" type="url" required placeholder="https://…hospitality-api…oraclecloud.com"></div>
                <div class="field"><label for="op-cid">Client ID</label><input id="op-cid" name="clientId" required autocomplete="off"></div>
                <div class="field"><label for="op-sec">Client secret</label><input id="op-sec" name="clientSecret" type="password" required autocomplete="off"></div>
                <div class="field"><label for="op-ent">Enterprise ID</label><input id="op-ent" name="enterpriseId" required autocomplete="off"></div>
                <div class="field"><label for="op-scope">Scope</label><input id="op-scope" name="scope" required autocomplete="off"></div>
                <div class="field"><label for="op-key">Application key</label><input id="op-key" name="appKey" type="password" required autocomplete="off"></div>
                <div class="field"><label for="op-hotel">Hotel ID</label><input id="op-hotel" name="hotelId" required placeholder="Property code"></div>
                <div class="field"><label for="op-date">Business date</label><input id="op-date" name="date" type="date" value="${yesterday}" required></div>
                <div class="field"><label for="op-ledger">Guest and AR ledger account</label><input id="op-ledger" name="ledgerAccount" inputmode="numeric" value="${DEFAULT_LEDGER}"></div>
              </div>
              <div class="field"><label for="op-map">Accounts per transaction code (optional)</label><textarea id="op-map" name="mapping" rows="3" placeholder="1000=3020&#10;9000=1900"></textarea></div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch from OPERA Cloud</button>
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
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderPreview(SAMPLE, true));
  try {
    const form = await request.formData();
    /** @type {Record<string, string>} */ const f = {};
    for (const [k, v] of form.entries()) f[k] = String(v);
    if (pathname === `${BASE_PATH}/fetch-api` || pathname === `${BASE_PATH}/check`) {
      const mapping = parseMapping(f.mapping ?? '');
      const ledgerAccount = ledgerAccountOf(f);
      /** @type {{ conn: Conn, statusId: string, date: string, result: Awaited<ReturnType<typeof readJob>> }} */
      let run;
      if (pathname === `${BASE_PATH}/fetch-api`) {
        run = await fetchApi(f);
      } else {
        const conn = { gateway: gatewayUrl(f.gateway ?? ''), appKey: (f.appKey ?? '').trim(), token: (f.token ?? '').trim(), hotelId: (f.hotelId ?? '').trim().toUpperCase() };
        const statusId = (f.statusId ?? '').trim();
        if (!conn.token || !conn.appKey || !/^[A-Za-z0-9_-]{1,128}$/.test(statusId)) throw new HttpError(400, 'Fetch the business date again.');
        run = { conn, statusId, date: isoDate(f.date), result: await readJob(conn, statusId, fetch) };
      }
      if (!run.result.ready) return htmlResponse(renderPending({ conn: run.conn, statusId: run.statusId, date: run.date, mapping: f.mapping ?? '', ledgerAccount, waitSeconds: run.result.waitSeconds }));
      if (run.result.postings.length === 0) throw new HttpError(400, `OPERA Cloud has no financial postings for ${run.conn.hotelId} on ${run.date}.`);
      return htmlResponse(renderPreview(buildVoucher(run.result.postings, { date: run.date, hotelId: run.conn.hotelId, mapping, ledgerAccount }), false));
    }
    if (pathname === `${BASE_PATH}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      if (f.confirm !== 'on') throw new HttpError(400, 'Confirm the verification checkbox first.');
      const v = /** @type {DayVoucher} */ (JSON.parse(f.voucherJson ?? '{}'));
      if (!Array.isArray(v.lines) || !v.lines.length || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(v.date)) || !/^[A-Z0-9_-]{1,20}$/.test(String(v.hotelId))) throw new HttpError(400, 'Voucher is empty.');
      if (v.lines.reduce((s, l) => s + Math.round(Number(l.signedMinor)), 0) !== 0 || !v.lines.every((l) => /^[0-9]{4}$/.test(String(l.account)))) throw new HttpError(400, 'Voucher must balance to 0.00.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (company && company.currencyCode !== v.currency) throw new HttpError(400, `The postings are in ${v.currency}, but the ReAI company uses ${company.currencyCode}.`);
      const marker = `OPERA ${v.hotelId} ${v.date}`;
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const existing = /** @type {Array<{ id: number, number: string, description?: string | null }>} */ (await reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: v.date, endDate: v.date, voucherType: 'manual' } }));
      const dup = existing.find((x) => typeof x.description === 'string' && x.description.startsWith(marker));
      if (dup) return htmlResponse(reaiCallout({ tone: 'warn', title: `Already booked (${dup.number})`, body: html`Duplicate prevented: <a href="${reaiOrigin(env)}/voucher/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${dup.number} ↗</a>.` }));
      const codes = /** @type {VatCode[]} */ (await reaiRequest(env, '/api/vat-codes', auth));
      /** @param {number} rate */
      const outputCode = (rate) => {
        const usable = codes.filter((c) => !c.reverseCharge && c.amountBasis === 'vat_inclusive' && Math.abs(c.rate - rate) < 0.001);
        const m = rate > 0 ? usable.find((c) => c.vatType === 'output_vat') : usable.find((c) => c.vatType === 'outside_scope') ?? usable.find((c) => c.vatType === 'exempt');
        if (!m) throw new HttpError(400, `ReAI has no output VAT code for ${rate} % in this company.`);
        return m.code;
      };
      const created = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        ...auth,
        method: 'POST',
        body: {
          date: v.date,
          description: marker,
          reviewReason: `${BRAND} business date imported via apps.reai.no. Check against the OPERA Cloud trial balance.`,
          postings: pairVoucherRows(v.lines.map((l) => ({
            accountNumber: String(l.account),
            postingDate: v.date,
            currencyCode: v.currency,
            amount: Number((Math.round(Number(l.signedMinor)) / 100).toFixed(2)),
            vatCode: l.kind === 'revenue' && l.ratePct !== null ? outputCode(Number(l.ratePct)) : '0',
            description: `${BRAND} ${l.code ? `${l.code} ` : ''}${l.label}`.slice(0, 200),
          }))),
        },
      }));
      return htmlResponse(reaiCallout({ tone: 'success', title: `Created review voucher ${created.number}`, body: html`Open in ReAI: <a href="${reaiOrigin(env)}/voucher/${created.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${created.number} ↗</a>.` }));
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
