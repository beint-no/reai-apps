// @ts-check
import { assertPublicHttpsUrl, isoDate, num, renderApiFetchCard } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';
import { pairVoucherRows } from '../../lib/voucher-rows.js';

/**
 * @typedef {{ date: string, merchant: string, account: string, amountMinor: number, vatRate: number | null, hint: string }} ExpenseLine
 *   amountMinor is positive for an expense and negative for a card refund. vatRate is the Revolut expense tax rate in percent, or null.
 * @typedef {{ lines: ExpenseLine[], skippedForeign: number, expensesMatched: number, expenseNote: string }} ExpenseBatch
 * @typedef {{ code: string, rate: number, description: string, vatType: string, amountBasis: string, reverseCharge: boolean }} VatCode
 * @typedef {{ account: string, vatRate: number | null, hint: string, splits: Array<{ label: string, account: string, amountMinor: number, vatRate: number | null }> }} ExpenseInfo
 */

const BRAND = 'Revolut Business';
const TITLE = 'Revolut Business Card Expenses';
const LEAD = 'Fetch completed Revolut Business card payments, card refunds and fees for a period, choose VAT per line and create one review voucher in ReAI against your Revolut bank account.';
const DEFAULT_CLEARING = '1925';
const DEFAULT_EXPENSE = '6800';
const FEE_ACCOUNT = '7770';
const API = 'https://b2b.revolut.com/api/1.0';
const API_HINT = 'Create an API key in the Revolut API Console (developer.revolut.com/console) with the permission Accounts → Transactions → Read, and Expenses → Expenses → Read to prefill VAT from your Revolut expenses. Paste the key and the private signing key (private.pem) that the console generated. Only NOK transactions are imported.';
const TX_PAGE = 1000;
const TX_MAX_PAGES = 10;
const EXPENSE_PAGE = 500;
const EXPENSE_MAX_PAGES = 10;
/** Expense states where the purchase is not a business expense (or was undone), so its VAT is not prefilled. */
const NO_PREFILL_STATES = new Set(['rejected', 'refund_requested', 'refunded', 'reverted']);

/** @type {ExpenseBatch} */
const SAMPLE = {
  skippedForeign: 0,
  expensesMatched: 2,
  expenseNote: '',
  lines: [
    { date: '2026-10-05', merchant: 'GitHub', account: DEFAULT_EXPENSE, amountMinor: 215000, vatRate: null, hint: 'Revolut: no VAT, Software' },
    { date: '2026-10-08', merchant: 'Clas Ohlson', account: DEFAULT_EXPENSE, amountMinor: 64900, vatRate: 25, hint: 'Revolut: VAT 25%, Office supplies' },
    { date: '2026-10-12', merchant: 'AWS EMEA', account: DEFAULT_EXPENSE, amountMinor: 384000, vatRate: null, hint: '' },
    { date: '2026-10-12', merchant: 'AWS EMEA · Revolut fee', account: FEE_ACCOUNT, amountMinor: 1920, vatRate: null, hint: '' },
    { date: '2026-10-14', merchant: 'Clas Ohlson · refund', account: DEFAULT_EXPENSE, amountMinor: -12900, vatRate: 25, hint: 'Revolut: VAT 25%, Office supplies, from the original payment' },
  ],
};

/**
 * Decodes a PKCS#8 PEM (or bare base64) Ed25519 private key.
 * @param {string} pem
 * @returns {Uint8Array<ArrayBuffer>}
 */
function pemToDer(pem) {
  const b64 = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  try {
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw new HttpError(400, 'The signing key must be the private.pem content from the Revolut API Console.');
  }
}

/**
 * Builds the Revolut signing headers: Ed25519 over timestamp + METHOD + /api path + query (no "?") + body.
 * @param {string} pem
 * @param {URL} url
 * @returns {Promise<Record<string, string>>}
 */
async function signHeaders(pem, url) {
  let key;
  try {
    key = await crypto.subtle.importKey('pkcs8', pemToDer(pem), { name: 'Ed25519' }, false, ['sign']);
  } catch {
    throw new HttpError(400, 'The signing key must be the private.pem content from the Revolut API Console.');
  }
  const timestamp = String(Date.now());
  const message = `${timestamp}GET${url.pathname}${url.search.replace(/^\?/, '')}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(message)));
  return { 'revolut-api-timestamp': timestamp, 'revolut-api-signature': btoa(String.fromCharCode(...sig)) };
}

const OSLO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Returns the Europe/Oslo calendar day of an ISO timestamp.
 * @param {unknown} ts
 * @param {string} fallback
 */
function osloDay(ts, fallback) {
  const ms = Date.parse(String(ts ?? ''));
  return Number.isFinite(ms) ? OSLO_DAY.format(ms) : fallback;
}

/** @param {string} day @param {number} delta */
const addDays = (day, delta) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

/**
 * Sends one GET to the Revolut Business API with the API key and, when given, the Ed25519 request signature.
 * @param {URL} url
 * @param {string} apiKey
 * @param {string} signingKey
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function revolutGet(url, apiKey, signingKey, fetchImpl) {
  assertPublicHttpsUrl(url.toString());
  return fetchImpl(url.toString(), {
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json', ...(signingKey ? await signHeaders(signingKey, url) : {}) },
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
}

/** @param {number | null} rate */
const rateText = (rate) => (rate === null ? 'no VAT' : `VAT ${rate}%`);

/**
 * Reads the VAT rate, accounting category and splits entered on a Revolut expense
 * (https://developer.revolut.com/docs/api/business#tag-expenses: splits[].amount, splits[].category.code/name,
 * splits[].tax_rate.percentage, state).
 * @param {any} expense
 * @param {number} totalMinor Absolute NOK amount of the transaction leg, or 0 when the line must not be split.
 * @param {string} fallbackAccount
 * @returns {ExpenseInfo}
 */
function expenseInfo(expense, totalMinor, fallbackAccount) {
  const state = String(expense?.state ?? '');
  /** @type {any[]} */ const raw = Array.isArray(expense?.splits) ? expense.splits : [];
  const splits = raw.map((s) => {
    const pct = s?.tax_rate?.percentage;
    const code = String(s?.category?.code ?? '').trim();
    return {
      label: String(s?.category?.name ?? '').trim().slice(0, 60),
      account: /^[0-9]{4}$/.test(code) ? code : fallbackAccount,
      amountMinor: Math.round(Math.abs(num(s?.amount?.amount)) * 100),
      currency: String(s?.amount?.currency ?? '').toUpperCase(),
      vatRate: typeof pct === 'number' && Number.isFinite(pct) && pct > 0 ? pct : null,
    };
  });
  const first = splits[0];
  if (!first || NO_PREFILL_STATES.has(state)) {
    return { account: fallbackAccount, vatRate: null, hint: state ? `Revolut expense ${state.replaceAll('_', ' ')}, VAT not prefilled` : '', splits: [] };
  }
  const pending = state === 'approved' ? '' : ` (${state.replaceAll('_', ' ')})`;
  const sameRate = splits.every((s) => s.vatRate === first.vatRate);
  const sameAccount = splits.every((s) => s.account === first.account);
  if (sameRate && sameAccount) {
    const labels = [...new Set(splits.map((s) => s.label).filter(Boolean))].join(', ');
    return { account: first.account, vatRate: first.vatRate, hint: `Revolut: ${rateText(first.vatRate)}${labels ? `, ${labels}` : ''}${pending}`, splits: [] };
  }
  const splittable = totalMinor > 0 && splits.every((s) => s.currency === 'NOK' && s.amountMinor > 0) && splits.reduce((t, s) => t + s.amountMinor, 0) === totalMinor;
  if (splittable) return { account: fallbackAccount, vatRate: null, hint: pending, splits };
  return { account: sameAccount ? first.account : fallbackAccount, vatRate: sameRate ? first.vatRate : null, hint: `Revolut: splits with different VAT or categories, choose per line${pending}`, splits: [] };
}

/**
 * Explains why Revolut did not return expense data; the import continues with manual VAT per line.
 * @param {Response} res
 */
async function expenseUnavailable(res) {
  let message = '';
  try {
    const body = /** @type {{ message?: unknown }} */ (await res.json());
    if (typeof body.message === 'string') message = body.message.slice(0, 160);
  } catch {
    // Ignore non-JSON error bodies.
  }
  const detail = `HTTP ${res.status}${message ? `: ${message}` : ''}`;
  if (res.status === 401 || res.status === 403) return `Revolut did not share expense data (${detail}). Give the API key the permission Expenses → Expenses → Read to prefill VAT, or choose VAT per line below.`;
  if (res.status === 422) return `The Expenses feature is not enabled in Revolut Business (${detail}). Choose VAT per line below.`;
  return `Revolut expense data could not be read (${detail}). Choose VAT per line below.`;
}

/**
 * Fetches completed NOK card payments, card refunds and fees from the Revolut Business API, and the expense data
 * (VAT rate and accounting category per split) the team entered for them in Revolut Expenses.
 * Docs: https://developer.revolut.com/docs/api/business#tag-transactions (GET /transactions with from, to (exclusive), count
 * up to 1000, state; newest first, paginate by passing the last created_at as to; legs[].amount, fee, currency, description;
 * merchant.name; completed_at; related_transaction_id for refunds). from/to filter on created_at, so the window is widened to
 * cover Oslo midnight and every transaction is dated by the Oslo day of created_at; consecutive periods therefore never
 * overlap or leave gaps.
 * https://developer.revolut.com/docs/api/business#tag-expenses (GET /expenses with from, to (exclusive) on expense_date,
 * count up to 500; newest first, paginate by passing the last expense_date as to; expense_date is the transaction's
 * completed_at; transaction_id links the transaction; scope expenses:read; 403/422 when the Expenses API or feature is off).
 * https://developer.revolut.com/docs/guides/api-console/create-key (API key permissions),
 * https://developer.revolut.com/docs/guides/api-console/make-a-request (Revolut-Api-Timestamp and Ed25519
 * Revolut-Api-Signature) and the OpenAPI spec https://github.com/revolut-engineering/revolut-openapi (yaml/business.yaml).
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<ExpenseBatch>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const apiKey = (creds.apiKey ?? '').trim();
  const signingKey = (creds.signingKey ?? '').trim();
  const from = isoDate(creds.fromDate);
  const to = isoDate(creds.toDate);
  if (!apiKey) throw new HttpError(400, 'Enter your Revolut Business API key.');
  if (to < from) throw new HttpError(400, 'The end date must be on or after the start date.');
  const expenseAccount = /^[0-9]{4}$/.test((creds.expenseAccount ?? '').trim()) ? (creds.expenseAccount ?? '').trim() : DEFAULT_EXPENSE;

  /** @type {Array<{ tx: any, date: string }>} */ const matched = [];
  let cursor = `${addDays(to, 1)}T00:00:00Z`;
  for (let page = 0; ; page++) {
    if (page === TX_MAX_PAGES) throw new HttpError(400, `Revolut returned more than ${TX_MAX_PAGES * TX_PAGE} completed transactions for ${from} to ${to}. Choose a shorter period.`);
    const url = new URL(`${API}/transactions`);
    url.searchParams.set('from', `${addDays(from, -1)}T22:00:00Z`);
    url.searchParams.set('to', cursor);
    url.searchParams.set('count', String(TX_PAGE));
    url.searchParams.set('state', 'completed');
    const res = await revolutGet(url, apiKey, signingKey, fetchImpl);
    if (!res.ok) {
      throw new HttpError(400, res.status === 401 || res.status === 403
        ? 'Revolut rejected the API key or signature. Check the key permission and the signing key.'
        : `Revolut returned HTTP ${res.status}.`);
    }
    const txs = /** @type {any[]} */ (await res.json());
    if (!Array.isArray(txs) || txs.length === 0) break;
    for (const tx of txs) {
      if (tx.state !== 'completed' || (tx.type !== 'card_payment' && tx.type !== 'card_refund' && tx.type !== 'fee')) continue;
      const date = osloDay(tx.created_at, to);
      if (date >= from && date <= to) matched.push({ tx, date });
    }
    const last = txs[txs.length - 1];
    if (txs.length < TX_PAGE || !last?.created_at) break;
    cursor = String(last.created_at);
  }

  // One sweep over the expenses whose expense_date (the transaction's completed_at) falls in the matched range, padded a day.
  /** @type {Set<string>} */ const wanted = new Set();
  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const { tx } of matched) {
    if (!(Array.isArray(tx.legs) ? tx.legs : []).some((/** @type {any} */ l) => String(l?.currency ?? '').toUpperCase() === 'NOK')) continue;
    const id = String((tx.type === 'card_refund' ? tx.related_transaction_id : tx.id) ?? '');
    if (id) wanted.add(id);
    const ms = Date.parse(String(tx.completed_at ?? tx.created_at ?? ''));
    if (Number.isFinite(ms)) { minMs = Math.min(minMs, ms); maxMs = Math.max(maxMs, ms); }
  }
  /** @type {Map<string, any>} */ const expenses = new Map();
  let expenseNote = '';
  if (wanted.size > 0 && Number.isFinite(minMs)) {
    let expenseTo = new Date(maxMs + 86_400_000).toISOString();
    for (let page = 0; ; page++) {
      if (page === EXPENSE_MAX_PAGES) { expenseNote = `Revolut has more than ${EXPENSE_MAX_PAGES * EXPENSE_PAGE} expenses in this period, so VAT was prefilled only for the newest. Check the remaining lines.`; break; }
      const url = new URL(`${API}/expenses`);
      url.searchParams.set('from', new Date(minMs - 86_400_000).toISOString());
      url.searchParams.set('to', expenseTo);
      url.searchParams.set('count', String(EXPENSE_PAGE));
      const res = await revolutGet(url, apiKey, signingKey, fetchImpl);
      if (!res.ok) { expenseNote = await expenseUnavailable(res); break; }
      const items = /** @type {any[]} */ (await res.json());
      if (!Array.isArray(items) || items.length === 0) break;
      for (const e of items) {
        const id = String(e?.transaction_id ?? '');
        if (wanted.has(id)) expenses.set(id, e);
      }
      const last = items[items.length - 1];
      if (items.length < EXPENSE_PAGE || expenses.size === wanted.size || !last?.expense_date) break;
      expenseTo = String(last.expense_date);
    }
  }

  /** @type {ExpenseLine[]} */ const lines = [];
  let skippedForeign = 0;
  for (const { tx, date } of matched) {
    for (const leg of Array.isArray(tx.legs) ? tx.legs : []) {
      const amountMinor = Math.round(num(leg.amount) * 100);
      const feeMinor = Math.round(Math.abs(num(leg.fee)) * 100);
      const refund = tx.type === 'card_refund' && amountMinor > 0;
      if (amountMinor >= 0 && feeMinor === 0 && !refund) continue;
      if (String(leg.currency ?? '').toUpperCase() !== 'NOK') { skippedForeign += 1; continue; }
      const merchant = String(tx.merchant?.name ?? leg.description ?? (tx.type === 'fee' ? 'Revolut fee' : 'Card payment')).trim().slice(0, 120);
      if (amountMinor < 0) {
        const fallback = tx.type === 'fee' ? FEE_ACCOUNT : expenseAccount;
        const expense = expenses.get(String(tx.id ?? ''));
        const info = expense ? expenseInfo(expense, -amountMinor, fallback) : null;
        if (info && info.splits.length > 0) {
          for (const s of info.splits) lines.push({ date, merchant: `${merchant} · ${s.label || 'split'}`.slice(0, 160), account: s.account, amountMinor: s.amountMinor, vatRate: s.vatRate, hint: `Revolut split: ${rateText(s.vatRate)}${info.hint}` });
        } else {
          lines.push({ date, merchant, account: info?.account ?? fallback, amountMinor: -amountMinor, vatRate: info?.vatRate ?? null, hint: info?.hint ?? '' });
        }
      }
      if (refund) {
        // Card refunds have no expense of their own; reuse the original payment's VAT when Revolut links it.
        const expense = expenses.get(String(tx.related_transaction_id ?? ''));
        const info = expense ? expenseInfo(expense, 0, expenseAccount) : null;
        lines.push({ date, merchant: `${merchant} · refund`, account: info?.account ?? expenseAccount, amountMinor: -amountMinor, vatRate: info?.vatRate ?? null, hint: info?.hint ? `${info.hint}, from the original payment` : '' });
      }
      if (feeMinor > 0) lines.push({ date, merchant: `${merchant} · Revolut fee`, account: FEE_ACCOUNT, amountMinor: feeMinor, vatRate: null, hint: '' });
    }
  }
  if (lines.length === 0) {
    throw new HttpError(400, skippedForeign > 0
      ? `Revolut returned no NOK card payments for ${from} to ${to}. Transactions in other currencies are not imported.`
      : `Revolut returned no completed card payments for ${from} to ${to}.`);
  }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  return { lines, skippedForeign, expensesMatched: expenses.size, expenseNote };
}

/**
 * ReAI input (deductible) VAT codes where the posted amount includes VAT.
 * @param {VatCode[]} codes
 */
const inputVatCodes = (codes) => codes.filter((c) => c.vatType === 'input_vat' && !c.reverseCharge && c.amountBasis === 'vat_inclusive' && c.rate > 0);

/**
 * The ReAI input VAT code for a Revolut tax rate, or '0' when the line has no VAT or ReAI has no code for that rate.
 * @param {VatCode[]} inputCodes
 * @param {number | null} rate
 */
const prefillCode = (inputCodes, rate) => (rate === null ? '0' : (inputCodes.find((c) => Math.abs(c.rate - rate) < 0.001)?.code ?? '0'));

/** @param {{ batch: ExpenseBatch, clearingAccount: string, vatCodes: VatCode[] | null, isSample?: boolean }} state */
function renderPreview(state) {
  const { lines, skippedForeign, expensesMatched, expenseNote } = state.batch;
  const inputCodes = inputVatCodes(state.vatCodes ?? []);
  const bookable = !state.isSample && state.vatCodes !== null;
  const disabled = state.vatCodes === null ? html` disabled` : '';
  const totalMinor = lines.reduce((s, l) => s + l.amountMinor, 0);
  const lastDate = lines.map((l) => l.date).sort().at(-1) ?? new Date().toISOString().slice(0, 10);
  const rows = lines.map((l, i) => {
    const code = prefillCode(inputCodes, l.vatRate);
    const missing = state.vatCodes !== null && l.vatRate !== null && code === '0' ? `ReAI has no input VAT code for ${l.vatRate}%.` : '';
    const options = state.vatCodes === null
      ? html`<option value="0">${l.vatRate === null ? 'No VAT' : `${l.vatRate}% (connect ReAI)`}</option>`
      : html`<option value="0">No VAT (0)</option>${inputCodes.map((c) => html`<option value="${c.code}"${c.code === code ? html` selected` : ''}>${c.code} · ${c.description}</option>`)}`;
    return html`<tr>
      <td class="mono">${l.date}</td>
      <td>${l.merchant}${l.hint || missing ? html`<br><small class="muted-note">${[l.hint, missing].filter(Boolean).join(' ')}</small>` : ''}</td>
      <td><input type="text" name="account_${i}" value="${l.account}" pattern="[0-9]{4}" inputmode="numeric" size="5" required aria-label="Account for line ${i + 1}"${disabled}></td>
      <td><select name="vat_${i}" aria-label="VAT for line ${i + 1}"${disabled}>${options}</select></td>
      <td class="num">${formatMinor(l.amountMinor)} NOK</td>
    </tr>`;
  });
  const table = html`<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Date</th><th>Merchant</th><th>Account</th><th>VAT</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="muted-note">VAT is optional per line. With a VAT code the amount is posted including VAT and ReAI separates the input VAT; a refund reverses it with its own line's code. Lines without VAT use code 0. Set reverse charge for services bought abroad in ReAI.</p>`;
  return reaiCard({
    eyebrow: 'REVOLUT BUSINESS → REAI REVIEW VOUCHER',
    title: `${lines.length} expense lines · ${lastDate.slice(0, 7)}`,
    badge: state.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: 'Balanced (0.00 diff)', tone: 'success' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Expense lines', value: String(lines.length) })}
        ${reaiMetric({ label: 'Net expenses', value: `${formatMinor(totalMinor)} NOK` })}
        ${reaiMetric({ label: 'Credit Revolut account', value: state.clearingAccount })}
      </div>
      ${skippedForeign > 0 ? reaiCallout({ tone: 'warn', body: `${skippedForeign} transactions in other currencies were skipped. Book them from the bank statement in ReAI.` }) : ''}
      ${expenseNote ? reaiCallout({ tone: 'warn', body: expenseNote }) : ''}
      ${expensesMatched > 0 ? reaiCallout({ tone: 'info', body: `VAT and accounts were prefilled from ${expensesMatched} Revolut expenses. Check each line against the receipt.` }) : ''}
      ${bookable
        ? html`<form class="stack-sm confirm-box" hx-post="/app/revolut/book" hx-target="#cd-book" hx-swap="innerHTML">
            ${table}
            <input type="hidden" name="linesJson" value="${JSON.stringify(lines)}"><input type="hidden" name="clearingAccount" value="${state.clearingAccount}">
            <label class="check-row"><input type="checkbox" name="c_receipts" required> I verified these ${BRAND} expenses and their VAT, and will attach receipts in ReAI.</label>
            <div><button type="submit" class="button primary">Create review voucher in ReAI</button></div>
          </form><div id="cd-book" class="stack-sm"></div>`
        : html`${table}${reaiCallout({ tone: 'info', body: state.isSample
          ? `Sample ${BRAND} batch loaded. Connect to ReAI and fetch a real period above to book it.`
          : 'Connect to ReAI and choose a company above, then fetch again to choose VAT per line and create the voucher.' })}`}
    `,
  });
}

/**
 * Creates the review voucher: one expense posting (with the line's VAT code) and one Revolut account posting (code 0)
 * per line, paired by `pairVoucherRows`, after a duplicate check.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {Array<ExpenseLine & { vatCode: string }>} lines
 * @param {string} clearingAccount
 * @returns {Promise<{ duplicate: boolean, id: number, number: string }>}
 */
export async function bookLines(env, auth, lines, clearingAccount) {
  const lastDate = lines.map((l) => l.date).sort().at(-1) ?? new Date().toISOString().slice(0, 10);
  const totalMinor = lines.reduce((s, l) => s + l.amountMinor, 0);
  const marker = `${BRAND} expenses ${lastDate.slice(0, 7)} (${lines.length} lines, ${totalMinor})`;
  const [existing, vatCodes] = await Promise.all([
    /** @type {Promise<Array<{ id: number, number: string, description?: string | null }>>} */ (reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: lastDate, endDate: lastDate, includeReversed: 'true' } })),
    /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', auth)),
  ]);
  const dup = existing.find((x) => typeof x.description === 'string' && x.description.startsWith(marker));
  if (dup) return { duplicate: true, id: dup.id, number: dup.number };
  const allowed = new Set(inputVatCodes(vatCodes).map((c) => c.code));
  /** @type {Array<{ accountNumber: string, postingDate: string, currencyCode: string, amount: number, vatCode: string, description: string, rowNumber: number }>} */
  const postings = [];
  for (const l of lines) {
    if (l.vatCode !== '0' && !allowed.has(l.vatCode)) throw new HttpError(400, `VAT code ${l.vatCode} on ${l.merchant} is not an input VAT code in ReAI.`);
    // Each line is paired with its own counter posting on the Revolut account on the same date (one debit + one credit per rowNumber).
    const pair = pairVoucherRows([
      { accountNumber: l.account, postingDate: l.date, currencyCode: 'NOK', amount: l.amountMinor / 100, vatCode: l.vatCode, description: l.merchant },
      { accountNumber: clearingAccount, postingDate: l.date, currencyCode: 'NOK', amount: -l.amountMinor / 100, vatCode: '0', description: 'Revolut Business' },
    ]);
    const offset = postings.length / 2;
    for (const p of pair) postings.push({ ...p, description: l.merchant.slice(0, 200), rowNumber: p.rowNumber + offset });
  }
  const created = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/manual-vouchers', { ...auth, method: 'POST', body: { date: lastDate, description: marker, reviewReason: `${BRAND} card expenses imported via apps.reai.no. Attach receipts and check the VAT codes.`, postings } }));
  return { duplicate: false, id: created.id, number: created.number };
}

/**
 * Loads the company's VAT codes for the preview when the browser is connected to ReAI.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {Request} request
 * @returns {Promise<VatCode[] | null>}
 */
async function previewVatCodes(env, request) {
  const session = await readSession(env, request);
  if (!session || session.tenantId <= 0) return null;
  return /** @type {Promise<VatCode[]>} */ (reaiRequest(env, '/api/vat-codes', { token: session.accessToken, tenantId: session.tenantId }));
}

/**
 * Handles /app/revolut/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  const basePath = '/app/revolut';
  if (pathname === basePath && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${basePath}/`, request.url), 301);
  if (pathname === `${basePath}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const body = html`
      <section class="app-intro"><p class="eyebrow">CORPORATE CARDS & EXPENSES</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-revolut-web', clientName: `ReAI ${BRAND} (Web)` })}
        ${renderApiFetchCard({
          basePath,
          targetId: 'card-output',
          brand: BRAND,
          hint: API_HINT,
          fields: [
            { name: 'apiKey', label: 'API key', type: 'password', placeholder: 'Revolut API key' },
            { name: 'signingKey', label: 'Signing private key (private.pem)', type: 'password', placeholder: '-----BEGIN PRIVATE KEY-----…', required: false },
            { name: 'fromDate', label: 'From date', type: 'date', defaultValue: '$MONTH_START' },
            { name: 'toDate', label: 'To date', type: 'date', defaultValue: '$TODAY' },
            { name: 'expenseAccount', label: 'Default expense account for card payments', defaultValue: DEFAULT_EXPENSE },
            { name: 'clearingAccount', label: 'ReAI account for the Revolut bank account', defaultValue: DEFAULT_CLEARING },
          ],
          sampleAction: true,
        })}
        <div id="card-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${basePath}/`, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    if (pathname === `${basePath}/sample`) return htmlResponse(renderPreview({ batch: SAMPLE, clearingAccount: DEFAULT_CLEARING, vatCodes: await previewVatCodes(env, request), isSample: true }));
    const form = await request.formData();
    if (pathname === `${basePath}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      const clearingAccount = (creds.clearingAccount ?? '').trim();
      if (!/^[0-9]{4}$/.test(clearingAccount)) throw new HttpError(400, 'Enter the four digit ReAI account for the Revolut bank account.');
      const [batch, vatCodes] = await Promise.all([fetchApi(creds), previewVatCodes(env, request)]);
      return htmlResponse(renderPreview({ batch, clearingAccount, vatCodes }));
    }
    if (pathname === `${basePath}/book`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      if (form.get('c_receipts') !== 'on') throw new HttpError(400, 'Confirm verification checkbox first.');
      const parsed = /** @type {ExpenseLine[]} */ (JSON.parse(String(form.get('linesJson') ?? '[]')));
      const clearingAccount = String(form.get('clearingAccount') ?? DEFAULT_CLEARING).trim();
      if (!Array.isArray(parsed) || parsed.length === 0 || !/^[0-9]{4}$/.test(clearingAccount)) throw new HttpError(400, 'Voucher is empty.');
      const lines = parsed.map((l, i) => ({
        ...l,
        merchant: String(l.merchant ?? '').slice(0, 200),
        account: String(form.get(`account_${i}`) ?? l.account).trim(),
        vatCode: String(form.get(`vat_${i}`) ?? '0').trim() || '0',
      }));
      for (const l of lines) {
        if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(l.date)) || !Number.isInteger(l.amountMinor) || l.amountMinor === 0) throw new HttpError(400, 'Voucher lines are invalid.');
        if (!/^[0-9]{4}$/.test(l.account)) throw new HttpError(400, `Enter a four digit account for ${l.merchant}.`);
      }
      const result = await bookLines(env, { token: session.accessToken, tenantId: session.tenantId }, lines, clearingAccount);
      const link = html`<a href="${reaiOrigin(env)}/voucher/${result.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Open voucher ${result.number} ↗</a>`;
      return htmlResponse(result.duplicate
        ? reaiCallout({ tone: 'warn', title: `Already booked (${result.number})`, body: html`Duplicate prevented: ${link}.` })
        : reaiCallout({ tone: 'success', title: `Created review voucher ${result.number}`, body: html`Open in ReAI: ${link}.` }));
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
