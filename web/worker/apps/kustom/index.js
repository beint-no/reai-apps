// @ts-check
import { fetchJson } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { currentMonthIso, formatMinor, loadActiveBanks, monthBounds } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';
import { pairVoucherRows } from '../../lib/voucher-rows.js';

/**
 * Settlements API `totals`, integers in minor units.
 * @typedef {{ sale: number, return: number, reversal: number, fee: number, tax: number, feeCorrection: number, charge: number, credit: number, holdback: number, release: number, repay: number, deposit: number, settlement: number, openingDebt: number, closingDebt: number }} KustomTotals
 * @typedef {{ reference: string, date: string, currency: string, type: string, merchantId: string, totals: KustomTotals, correctionsMinor: number }} KustomPayout
 * @typedef {'bank' | 'clearing' | 'fee'} LineTarget
 * @typedef {{ target: LineTarget, description: string, signedMinor: number }} KustomLine
 */

const SLUG = 'kustom';
const BRAND = 'Kustom';
const BASE = `/app/${SLUG}`;
const TITLE = 'Kustom Settlements to ReAI';
const LEAD = 'Fetch Kustom payouts for one month and create one balanced review voucher per payout in ReAI: bank, sales captured against the Kustom clearing account, returns, holdbacks, debt and Kustom fees.';
const LIVE_API = 'https://api.kustom.co/settlements/v1';
const PLAYGROUND_API = 'https://api.playground.kustom.co/settlements/v1';
const CLEARING_ACCOUNT = '1579';
const DEFAULT_FEE_ACCOUNT = '7770';
/** Transaction lines that make up the API's untotalled corrections (Settlement report fields). */
const CORRECTION_TYPES = new Set(['CREDITED_CORRECTION', 'CORRECTION_DISPUTE']);

/** @param {unknown} v */
const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

/** @param {string} iso @returns {string} Calendar day in Norwegian time, or '' when unparseable. */
function osloDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' });
}

/**
 * Production and playground credentials are not interchangeable; the password prefix tells them apart
 * (`kco_live_api_` / `kco_test_api_`, https://docs.kustom.co/api/authentication.md).
 * @param {string} password
 */
function apiBase(password) {
  return password.startsWith('kco_test_') ? PLAYGROUND_API : LIVE_API;
}

/** @param {string} username @param {string} password */
function authHeaders(username, password) {
  return { authorization: `Basic ${btoa(`${username}:${password}`)}`, accept: 'application/json' };
}

/** @param {Record<string, string>} creds */
function credentials(creds) {
  const username = (creds.apiUsername ?? '').trim();
  const password = (creds.apiPassword ?? '').trim();
  if (!username || !password) throw new HttpError(400, 'Enter the Kustom API username and password.');
  return { username, password, base: apiBase(password) };
}

/**
 * Payout without corrections, from the documented formula. Corrections have no total, so they are the remainder.
 * https://docs.kustom.co/finance/settlement-report-fields.md#how-the-settlement-amount-adds-up
 * @param {KustomTotals} t
 */
export function formulaWithoutCorrections(t) {
  return t.sale - t.return - t.reversal - t.fee - t.tax + t.feeCorrection - t.charge + t.credit - t.holdback + t.release - t.repay + t.deposit;
}

/** @param {any} p @returns {KustomPayout} */
function mapPayout(p) {
  const t = p?.totals ?? {};
  /** @type {KustomTotals} */
  const totals = {
    sale: int(t.sale_amount),
    return: int(t.return_amount),
    reversal: int(t.reversal_amount),
    fee: int(t.fee_amount),
    tax: int(t.tax_amount),
    feeCorrection: int(t.fee_correction_amount),
    charge: int(t.charge_amount),
    credit: int(t.credit_amount),
    holdback: int(t.holdback_amount),
    release: int(t.release_amount),
    repay: int(t.repay_amount),
    deposit: int(t.deposit_amount),
    settlement: int(t.settlement_amount),
    openingDebt: int(t.opening_debt_balance_amount),
    closingDebt: int(t.closing_debt_balance_amount),
  };
  return {
    reference: String(p?.payment_reference ?? '').trim(),
    date: osloDay(String(p?.payout_date ?? '')),
    currency: String(p?.currency_code ?? '').toUpperCase(),
    type: String(p?.merchant_settlement_type ?? '').toUpperCase(),
    merchantId: String(p?.merchant_id ?? ''),
    totals,
    correctionsMinor: totals.settlement - formulaWithoutCorrections(totals),
  };
}

/**
 * Lists the Kustom payouts created in one month (Europe/Oslo calendar).
 * Docs: https://docs.kustom.co/api/settlements.md, OpenAPI https://docs.kustom.co/openapi/settlements.yaml
 * (GET /payouts with start_date, end_date as UTC date-times, size up to 500, offset; pagination.total),
 * https://docs.kustom.co/api/authentication.md (HTTP Basic, API username and password from Portal Developers → API).
 * @param {Record<string, string>} creds `apiUsername`, `apiPassword`, `month` (YYYY-MM)
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<KustomPayout[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const { username, password, base } = credentials(creds);
  const bounds = monthBounds((creds.month ?? '').trim());
  // Oslo is UTC+1 or +2: start two hours before the first UTC midnight and filter on the Oslo day.
  const startMs = Date.parse(`${bounds.start}T00:00:00Z`) - 2 * 3_600_000;
  const query = `start_date=${encodeURIComponent(new Date(startMs).toISOString().slice(0, 19) + 'Z')}&end_date=${encodeURIComponent(`${bounds.lastDay}T23:59:59Z`)}&size=500`;
  /** @type {KustomPayout[]} */
  const payouts = [];
  let offset = 0;
  for (let page = 0; ; page++) {
    if (page === 10) throw new HttpError(400, 'Kustom returned more payouts than this app reads in one month.');
    const data = await fetchJson(`${base}/payouts?${query}&offset=${offset}`, { headers: authHeaders(username, password) }, BRAND, fetchImpl);
    /** @type {any[]} */
    const rows = Array.isArray(data?.payouts) ? data.payouts : [];
    for (const p of rows) {
      const mapped = mapPayout(p);
      if (mapped.reference && mapped.date >= bounds.start && mapped.date <= bounds.lastDay) payouts.push(mapped);
    }
    offset += rows.length;
    const total = Number(data?.pagination?.total ?? 0);
    if (rows.length === 0 || offset >= total) break;
  }
  return payouts.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/**
 * Reads one payout and its settlement status header.
 * Docs: GET /payouts/{payment_reference}; `K-Settlement-Status` header (https://docs.kustom.co/finance.md).
 * @param {Record<string, string>} creds
 * @param {string} reference
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function fetchPayout(creds, reference, fetchImpl = fetch) {
  const { username, password, base } = credentials(creds);
  const res = await fetchImpl(`${base}/payouts/${encodeURIComponent(reference)}`, { headers: authHeaders(username, password), redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) throw new HttpError(400, `Kustom has no payout ${reference}.`);
  if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Kustom API rejected the API username and password.');
  if (!res.ok) throw new HttpError(400, `Kustom API returned HTTP ${res.status}.`);
  return { payout: mapPayout(await res.json()), status: res.headers.get('k-settlement-status') ?? '' };
}

/**
 * Sums the correction lines of one payout, the part of settlement_amount without a total.
 * Docs: GET /transactions?payment_reference=&size=500&offset= (TransactionCollection).
 * @param {Record<string, string>} creds
 * @param {string} reference
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<{ signed: number, absolute: number, lines: number }>}
 */
export async function fetchCorrections(creds, reference, fetchImpl = fetch) {
  const { username, password, base } = credentials(creds);
  let signed = 0;
  let absolute = 0;
  let lines = 0;
  let offset = 0;
  for (let page = 0; ; page++) {
    if (page === 20) throw new HttpError(400, `Kustom payout ${reference} has more transaction lines than this app reads.`);
    const data = await fetchJson(`${base}/transactions?payment_reference=${encodeURIComponent(reference)}&size=500&offset=${offset}`, { headers: authHeaders(username, password) }, BRAND, fetchImpl);
    /** @type {any[]} */
    const rows = Array.isArray(data?.transactions) ? data.transactions : [];
    for (const t of rows) {
      if (CORRECTION_TYPES.has(String(t?.detailed_type ?? '')) || String(t?.type ?? '') === 'CORRECTION') {
        signed += int(t.amount);
        absolute += Math.abs(int(t.amount));
        lines += 1;
      }
    }
    offset += rows.length;
    const total = Number(data?.pagination?.total ?? 0);
    if (rows.length === 0 || offset >= total) break;
  }
  return { signed, absolute, lines };
}

/** @param {KustomPayout} p @param {string} currency @returns {string} Why the payout cannot be booked here, or ''. */
function bookingProblem(p, currency) {
  if (p.type === 'GROSS_FEE') return 'Fee settlement collected by Kustom invoice: book the invoice';
  if (p.type !== 'NET' && p.type !== 'GROSS') return `Settlement type ${p.type || 'unknown'}: book manually`;
  if (p.currency !== currency) return `${p.currency} payout, company currency is ${currency}`;
  return '';
}

/**
 * Builds the voucher lines for one payout (positive debit, negative credit, minor units).
 * Customer money (sales, returns, reversals), holdbacks and debt movements and other credits and charges go to
 * the Kustom clearing account; Kustom fees with their VAT go to the fee account; the payout goes to the bank.
 * @param {KustomPayout} p
 * @returns {KustomLine[]}
 */
export function buildLines(p) {
  const t = p.totals;
  /** @type {KustomLine[]} */
  const lines = [];
  /** @param {LineTarget} target @param {string} description @param {number} signedMinor */
  const add = (target, description, signedMinor) => {
    if (signedMinor !== 0) lines.push({ target, description: `${BRAND} ${p.reference} ${description}`, signedMinor });
  };
  add('bank', 'payout', t.settlement);
  add('clearing', 'sales captured', -t.sale);
  add('clearing', 'returns', t.return);
  add('clearing', 'reversals (disputes)', t.reversal);
  add('fee', 'fees incl. VAT on fees', t.fee + t.tax);
  add('fee', 'fee refunds', -t.feeCorrection);
  add('clearing', 'charges', t.charge);
  add('clearing', 'credits', -t.credit);
  add('clearing', 'holdback', t.holdback);
  add('clearing', 'holdback released', -t.release);
  add('clearing', 'debt repaid', t.repay);
  add('clearing', 'debt added', -t.deposit);
  add('clearing', 'corrections', -p.correctionsMinor);
  return lines;
}

/** @returns {KustomPayout} */
function samplePayout() {
  const totals = { sale: 4_865_000, return: 129_900, reversal: 0, fee: 121_625, tax: 0, feeCorrection: 3_248, charge: 0, credit: 0, holdback: 0, release: 0, repay: 0, deposit: 0, settlement: 0, openingDebt: 0, closingDebt: 0 };
  totals.settlement = formulaWithoutCorrections(totals);
  return { reference: 'XISA93DJ', date: '2026-10-14', currency: 'NOK', type: 'NET', merchantId: 'N100123', totals, correctionsMinor: 0 };
}

/**
 * @param {{ payouts: KustomPayout[], month: string, currency: string, isSample?: boolean, creds?: Record<string, string>, bankId?: number, subAccountId?: number, feeAccount?: string }} state
 */
function renderReview(state) {
  const { payouts, month, currency } = state;
  const bookable = payouts.filter((p) => !bookingProblem(p, currency));
  const sum = (/** @type {(t: KustomTotals) => number} */ f) => bookable.reduce((s, p) => s + f(p.totals), 0);
  return reaiCard({
    eyebrow: 'KUSTOM SETTLEMENTS → REAI REVIEW VOUCHERS',
    title: `${BRAND} · ${month}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${bookable.length} of ${payouts.length} bookable`, tone: bookable.length ? 'success' : 'warn' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Sales captured', value: `${formatMinor(sum((t) => t.sale))} ${currency}` })}
        ${reaiMetric({ label: 'Kustom fees', value: `${formatMinor(sum((t) => t.fee + t.tax - t.feeCorrection))} ${currency}`, detail: 'Incl. VAT on fees, after fee refunds' })}
        ${reaiMetric({ label: 'Paid out', value: `${formatMinor(sum((t) => t.settlement))} ${currency}` })}
      </div>
      ${payouts.length === 0
        ? reaiCallout({ tone: 'info', body: `Kustom has no payouts created in ${month}.` })
        : payouts.map((p) => {
            const problem = bookingProblem(p, currency);
            const lines = buildLines(p);
            const balance = lines.reduce((s, l) => s + l.signedMinor, 0);
            return html`<div class="stack-sm" id="${SLUG}-row-${p.reference}">
              <h3>${p.date} · ${p.reference} · ${p.type} ${problem ? reaiBadge({ text: problem, tone: 'warn' }) : ''}</h3>
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Account</th><th>Posting</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
                <tbody>${lines.map((l) => html`<tr>
                  <td class="mono">${l.target === 'bank' ? 'Bank' : l.target === 'clearing' ? CLEARING_ACCOUNT : state.feeAccount ?? DEFAULT_FEE_ACCOUNT}</td><td>${l.description}</td>
                  <td class="num">${l.signedMinor > 0 ? formatMinor(l.signedMinor) : ''}</td><td class="num">${l.signedMinor < 0 ? formatMinor(-l.signedMinor) : ''}</td>
                </tr>`)}</tbody>
              </table></div>
              ${p.correctionsMinor !== 0 ? html`<p class="muted-note">Corrections of ${formatMinor(p.correctionsMinor)} ${p.currency} have no Kustom total. They are checked against the payout's correction lines before booking.</p>` : ''}
              ${problem || balance !== 0
                ? ''
                : state.isSample || !state.creds
                  ? html`<p class="muted-note">Demo only.</p>`
                  : html`<form class="stack-sm confirm-box" hx-post="${BASE}/book" hx-target="#${SLUG}-row-${p.reference}" hx-swap="outerHTML">
                      <input type="hidden" name="reference" value="${p.reference}">
                      <input type="hidden" name="apiUsername" value="${state.creds.apiUsername ?? ''}"><input type="hidden" name="apiPassword" value="${state.creds.apiPassword ?? ''}">
                      <input type="hidden" name="bankId" value="${state.bankId ?? 0}"><input type="hidden" name="subAccountId" value="${state.subAccountId ?? 0}"><input type="hidden" name="feeAccount" value="${state.feeAccount ?? DEFAULT_FEE_ACCOUNT}">
                      <label class="check-row"><input type="checkbox" name="confirm" required> I checked this payout against the Kustom settlement report.</label>
                      <div><button type="submit" class="button primary">Create review voucher</button></div>
                    </form>`}
            </div>`;
          })}
      <p class="muted-note">Sales, returns, reversals, holdbacks, debt and other Kustom credits and charges go to the Kustom clearing account (${CLEARING_ACCOUNT}), the same account ReAI's WooCommerce Kustom accounting debits for captured payments. Kustom fees and the VAT Kustom charges on them go to the fee account with VAT code 0. Only NET and GROSS payouts in the company currency are booked.</p>
      ${state.isSample ? reaiCallout({ tone: 'info', body: 'Synthetic Kustom payout loaded. Connect to ReAI and fetch a real month to book.' }) : ''}
    `,
  });
}

/**
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ accessToken: string, tenantId: number }} session
 * @returns {Promise<Array<{ id: number, accountNumber: string, name: string }>>}
 */
async function loadClearingSubAccounts(env, session) {
  return /** @type {Array<{ id: number, accountNumber: string, name: string }>} */ (
    await reaiRequest(env, '/api/general-sub-accounts', { token: session.accessToken, tenantId: session.tenantId, query: { accountNumber: CLEARING_ACCOUNT } })
  );
}

/**
 * Handles /app/kustom/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE}/`, request.url), 301);
  if (pathname === `${BASE}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    /** @type {Array<{ id: number, displayName: string, currencyCode: string, ledgerAccountNumber: string }>} */
    let banks = [];
    /** @type {Array<{ id: number, accountNumber: string, name: string }>} */
    let subs = [];
    if (session && session.tenantId > 0) {
      [banks, subs] = await Promise.all([loadActiveBanks(env, session).catch(() => []), loadClearingSubAccounts(env, session).catch(() => [])]);
    }
    const body = html`
      <section class="app-intro"><p class="eyebrow">PAYMENTS & PAYOUTS</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} Settlements (Web)` })}
        ${reaiCard({
          eyebrow: 'LIVE KUSTOM SETTLEMENTS API',
          title: 'Fetch Kustom payouts',
          body: html`
            <p class="muted-note">In the Kustom Portal open Developers, API and click Generate new (admin or super admin role). Copy the API username (Key ID) and the API password. Playground passwords (kco_test_api_) use the playground API. The credentials are used only for these requests and are never stored.</p>
            <form class="stack" hx-post="${BASE}/review" hx-target="#${SLUG}-output" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="ku-user">API username</label><input id="ku-user" name="apiUsername" type="text" autocomplete="off" required placeholder="N100123-abc123"></div>
                <div class="field"><label for="ku-pass">API password</label><input id="ku-pass" name="apiPassword" type="password" autocomplete="off" required placeholder="kco_live_api_…"></div>
                <div class="field"><label for="ku-month">Payout month</label><input id="ku-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${currentMonthIso()}" required placeholder="YYYY-MM"></div>
                <div class="field"><label for="ku-bank">ReAI bank account</label><select id="ku-bank" name="bankId"><option value="0">${banks.length > 0 ? 'Select bank account' : 'Connect to ReAI to load banks'}</option>${banks.map((b) => html`<option value="${b.id}">${b.displayName} (${b.ledgerAccountNumber} · ${b.currencyCode})</option>`)}</select></div>
                <div class="field"><label for="ku-sub">Kustom clearing (${CLEARING_ACCOUNT})</label><select id="ku-sub" name="subAccountId"><option value="0">${subs.length > 0 ? 'Select subaccount' : `Create a ${CLEARING_ACCOUNT} subaccount in ReAI first`}</option>${subs.map((s) => html`<option value="${s.id}">${s.accountNumber} ${s.name}</option>`)}</select></div>
                <div class="field"><label for="ku-fee">Fee expense account</label><input id="ku-fee" name="feeAccount" type="text" pattern="[0-9]{4}" value="${DEFAULT_FEE_ACCOUNT}" required></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Review Kustom payouts</button>
                <button type="button" class="button secondary" hx-post="${BASE}/sample" hx-target="#${SLUG}-output" hx-swap="innerHTML">Load sample review</button>
              </div>
            </form>
          `,
        })}
        <div id="${SLUG}-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${BASE}/`, body }));
  }

  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE}/sample`) return htmlResponse(renderReview({ payouts: [samplePayout()], month: '2026-10', currency: 'NOK', isSample: true }));

  try {
    const form = await request.formData();
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
    const company = session.tenants.find((t) => t.id === session.tenantId);
    if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
    const creds = { apiUsername: String(form.get('apiUsername') ?? ''), apiPassword: String(form.get('apiPassword') ?? '') };
    const bankId = Number(form.get('bankId') ?? '0');
    const subAccountId = Number(form.get('subAccountId') ?? '0');
    const feeAccount = String(form.get('feeAccount') ?? '').trim();
    if (!/^[0-9]{4}$/.test(feeAccount)) throw new HttpError(400, 'The fee account must be 4 digits.');

    if (pathname === `${BASE}/review`) {
      if (!(bankId > 0) || !(subAccountId > 0)) throw new HttpError(400, `Select the ReAI bank account and the Kustom clearing subaccount on ${CLEARING_ACCOUNT}.`);
      const month = String(form.get('month') ?? '').trim();
      const payouts = await fetchApi({ ...creds, month });
      return htmlResponse(renderReview({ payouts, month, currency: company.currencyCode, creds, bankId, subAccountId, feeAccount }));
    }

    if (pathname === `${BASE}/book`) {
      if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm that you checked the payout first.');
      const reference = String(form.get('reference') ?? '').trim();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(reference)) throw new HttpError(400, 'Fetch the Kustom payouts again.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const [{ payout, status }, banks, subs] = await Promise.all([fetchPayout(creds, reference), loadActiveBanks(env, session), loadClearingSubAccounts(env, session)]);
      const bank = banks.find((b) => b.id === bankId);
      if (!bank) throw new HttpError(400, 'Select an active ReAI bank account in the company currency.');
      if (!subs.some((s) => s.id === subAccountId)) throw new HttpError(400, `Select a ReAI subaccount on ${CLEARING_ACCOUNT}.`);
      const problem = bookingProblem(payout, company.currencyCode);
      if (problem) throw new HttpError(400, `Kustom payout ${reference}: ${problem}.`);
      if (payout.correctionsMinor !== 0) {
        const c = await fetchCorrections(creds, reference);
        if (c.signed !== payout.correctionsMinor && c.absolute !== Math.abs(payout.correctionsMinor)) {
          throw new HttpError(400, `Kustom payout ${reference} does not add up: ${formatMinor(payout.correctionsMinor)} is unexplained by its correction lines. Book it manually from the settlement report.`);
        }
      }
      const lines = buildLines(payout);
      if (lines.length === 0 || lines.reduce((s, l) => s + l.signedMinor, 0) !== 0) throw new HttpError(400, 'The payout does not balance, so it was not sent to ReAI.');

      const marker = `${BRAND} payout ${reference}`;
      const existing = /** @type {Array<{ id: number, number: string, description?: string | null }>} */ (await reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: payout.date, endDate: payout.date, voucherType: 'manual' } }));
      const dup = existing.find((v) => typeof v.description === 'string' && v.description.startsWith(marker));
      if (dup) return htmlResponse(reaiCallout({ tone: 'warn', title: `Already booked (${dup.number})`, body: html`Duplicate prevented: <a href="${reaiOrigin(env)}/voucher/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${dup.number} ↗</a>.` }));

      const postings = pairVoucherRows(lines.map((l) => ({
        accountNumber: l.target === 'bank' ? bank.ledgerAccountNumber : l.target === 'clearing' ? CLEARING_ACCOUNT : feeAccount,
        ...(l.target === 'bank' ? { companyBankId: bank.id } : {}),
        ...(l.target === 'clearing' ? { subAccountId } : {}),
        postingDate: payout.date,
        currencyCode: payout.currency,
        amount: Number((l.signedMinor / 100).toFixed(2)),
        vatCode: '0',
        description: l.description,
      })));
      const flags = [
        payout.totals.charge || payout.totals.credit ? 'Kustom charges or credits are on the clearing account; reclassify them from the settlement report.' : '',
        payout.correctionsMinor ? 'Corrections are on the clearing account.' : '',
        status ? `Kustom settlement status: ${status}.` : '',
      ].filter(Boolean).join(' ');
      const created = /** @type {{ id: number, number: string, webUrl?: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
        ...auth,
        method: 'POST',
        body: {
          date: payout.date,
          description: `${marker} (${payout.type}, merchant ${payout.merchantId})`.slice(0, 250),
          reviewReason: `${BRAND} settlement imported via apps.reai.no. Attach the Kustom payout PDF (VAT invoice) from the Kustom Portal. ${flags}`.trim().slice(0, 1000),
          postings,
        },
      }));
      const href = created.webUrl ?? `${reaiOrigin(env)}/voucher/${created.id}?tenantId=${session.tenantId}`;
      return htmlResponse(reaiCallout({ tone: 'success', title: `Created review voucher ${created.number} for ${reference}`, body: html`<a href="${href}" target="_blank" rel="noopener">Open voucher ${created.number} ↗</a>. Match the bank posting to the bank feed in ReAI bank reconciliation.` }));
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse(`Unknown ${BRAND} route.`, 404);
}
