// @ts-check
import { readSession } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError } from '../../lib/http.js';
import { currentMonthIso, formatMinor, loadActiveBanks, loadPendingBankTransactions, matchPayouts, monthBounds } from '../../lib/reconcile.js';
import { handleSettlementVoucher, makeSettlement, osloDay, renderSettlementCard } from '../../lib/settlement-voucher.js';
import { reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/** Latest stable (GA) API version in https://docs.stripe.com/changelog as of 2026-11-28. */
export const STRIPE_VERSION = '2026-11-18.endive';
const BRAND = 'Stripe';
const BASE = '/app/stripe';
/** Stripe calls allowed per payout review: payout pages plus balance transaction pages per payout. */
const MAX_STRIPE_CALLS = 40;
const CONCURRENCY = 4;

/**
 * @typedef {{ id: string, amount: number, currency: string, arrival_date: number, automatic: boolean, method?: string, reconciliation_status?: string, status: string, statement_descriptor?: string | null, livemode?: boolean }} StripePayout
 * @typedef {{ id: string, amount: number, fee: number, net: number, currency: string, type: string, reporting_category: string, fee_details?: Array<{ amount: number, type: string }> }} StripeBalanceTx
 */

/**
 * @param {string} path
 * @param {string} key
 * @param {URLSearchParams} query
 * @param {{ calls: number }} budget
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function stripeGet(path, key, query, budget, fetchImpl) {
  budget.calls += 1;
  if (budget.calls > MAX_STRIPE_CALLS) throw new BudgetError();
  const res = await fetchImpl(`https://api.stripe.com/v1/${path}?${query}`, {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json', 'stripe-version': STRIPE_VERSION },
    redirect: 'manual',
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 429) throw new HttpError(429, 'Stripe rate limit reached. Wait a few seconds and try again.');
  if (!res.ok) {
    throw new HttpError(400, res.status === 401
      ? 'Stripe rejected this key. Paste a restricted key (rk_live_ or rk_test_).'
      : res.status === 403
        ? 'The Stripe key lacks access. Give the restricted key Read on Balance and Payouts.'
        : `Stripe returned HTTP ${res.status}.`);
  }
  return res.json();
}

class BudgetError extends Error {}

/**
 * Splits one balance transaction into settlement parts. `amount` is gross and `fee` is what Stripe
 * withheld, so `net = amount - fee`; the payout's own transaction (category `payout`) is skipped.
 * @param {StripeBalanceTx} tx
 * @returns {import('../../lib/settlement-voucher.js').SettlementPart[]}
 */
export function partsForTx(tx) {
  const cat = String(tx.reporting_category ?? '');
  if (cat === 'payout' || tx.type === 'payout') return [];
  const amount = Math.round(Number(tx.amount) || 0);
  const fee = Math.round(Number(tx.fee) || 0);
  const tax = (tx.fee_details ?? []).filter((d) => d.type === 'tax').reduce((s, d) => s + Math.round(Number(d.amount) || 0), 0);
  /** @type {import('../../lib/settlement-voucher.js').SettlementPart[]} */
  const parts = [];
  if (cat === 'charge' || cat === 'charge_failure') parts.push({ kind: 'sales', label: 'Charges', minor: amount });
  else if (cat === 'refund' || cat === 'refund_failure' || cat === 'partial_capture_reversal') parts.push({ kind: 'refunds', label: 'Refunds', minor: amount });
  else if (cat === 'dispute' || cat === 'dispute_reversal') parts.push({ kind: 'chargebacks', label: 'Disputes', minor: amount });
  else if (cat === 'fee' || cat === 'platform_earning' || cat === 'platform_earning_refund') parts.push({ kind: 'fees', label: 'Stripe fees', minor: amount });
  // Category tax is typically VAT on Stripe fees (reporting categories reference).
  else if (cat === 'tax') parts.push({ kind: 'fees', label: 'Stripe fees', minor: amount, vatMinor: amount });
  else if (cat === 'payout_reversal') parts.push({ kind: 'other', label: 'Payout reversals', minor: amount });
  else parts.push({ kind: 'other', label: `Other (${cat || tx.type})`.slice(0, 60), minor: amount });
  if (fee !== 0) parts.push({ kind: 'fees', label: 'Stripe fees', minor: -fee, ...(tax ? { vatMinor: -tax } : {}) });
  return parts;
}

/**
 * Lists paid Stripe payouts arriving in the month and the balance transactions each one paid out.
 * Docs: https://docs.stripe.com/api/payouts/list (arrival_date[gte]/[lt], status=paid, limit 100, starting_after),
 * https://docs.stripe.com/api/balance_transactions/list (payout=<id>, automatic payouts only),
 * https://docs.stripe.com/api/balance_transactions/object (amount gross, fee, net = amount - fee, reporting_category),
 * https://docs.stripe.com/reports/reporting-categories.
 * @param {string} key
 * @param {string} month YYYY-MM
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function fetchStripePayouts(key, month, fetchImpl = fetch) {
  if (!/^rk_(live|test)_[A-Za-z0-9]+$/.test(key)) throw new HttpError(400, 'Use a restricted Stripe key beginning with rk_live_ or rk_test_.');
  const bounds = monthBounds(month);
  const budget = { calls: 0 };
  // arrival_date is the bank arrival day at 00:00 UTC, so UTC month bounds select the right days.
  const from = Date.parse(`${bounds.start}T00:00:00Z`) / 1000;
  const to = Date.parse(`${bounds.end}T00:00:00Z`) / 1000;
  /** @type {StripePayout[]} */
  const payouts = [];
  /** @type {string | undefined} */
  let after;
  for (let page = 0; page < 3; page++) {
    const q = new URLSearchParams({ 'arrival_date[gte]': String(from), 'arrival_date[lt]': String(to), status: 'paid', limit: '100' });
    if (after) q.set('starting_after', after);
    const res = /** @type {{ data?: StripePayout[], has_more?: boolean }} */ (await stripeGet('payouts', key, q, budget, fetchImpl));
    const rows = res.data ?? [];
    payouts.push(...rows);
    if (!res.has_more || rows.length === 0) break;
    if (page === 2) throw new HttpError(400, 'Stripe has more than 300 payouts in this month; one review cannot cover them.');
    after = rows.at(-1)?.id;
  }
  /** @type {Map<string, StripeBalanceTx[] | null>} */
  const txByPayout = new Map();
  // Only standard automatic payouts can be itemized (payout filter and reconciliation_status are documented for them only).
  const itemizable = (/** @type {StripePayout} */ p) => p.automatic && p.method !== 'instant' && p.reconciliation_status === 'completed';
  const automatic = payouts.filter(itemizable);
  let next = 0;
  let exhausted = false;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, automatic.length) }, async () => {
    while (next < automatic.length && !exhausted) {
      const p = /** @type {StripePayout} */ (automatic[next++]);
      /** @type {StripeBalanceTx[]} */
      const txs = [];
      /** @type {string | undefined} */
      let cursor;
      try {
        for (;;) {
          const q = new URLSearchParams({ payout: p.id, limit: '100' });
          if (cursor) q.set('starting_after', cursor);
          const res = /** @type {{ data?: StripeBalanceTx[], has_more?: boolean }} */ (await stripeGet('balance_transactions', key, q, budget, fetchImpl));
          const rows = res.data ?? [];
          txs.push(...rows);
          if (!res.has_more || rows.length === 0) break;
          cursor = rows.at(-1)?.id;
        }
        txByPayout.set(p.id, txs);
      } catch (err) {
        if (!(err instanceof BudgetError)) throw err;
        exhausted = true;
        txByPayout.set(p.id, null);
      }
    }
  }));
  const settlements = payouts.map((p) => {
    const txs = txByPayout.get(p.id);
    const base = { id: p.id, date: osloDay(p.arrival_date), currency: p.currency, reference: p.id, netMinor: p.amount };
    if (!p.automatic || p.method === 'instant') return makeSettlement({ ...base, parts: [], note: 'Manual or instant payout: Stripe cannot list its transactions.' });
    if (p.reconciliation_status !== 'completed') return makeSettlement({ ...base, parts: [], note: 'Stripe has not finished reconciling this payout yet.' });
    if (!txs) return makeSettlement({ ...base, parts: [], note: 'Not loaded: too many transactions this month for one review.' });
    return makeSettlement({ ...base, parts: txs.flatMap(partsForTx) });
  });
  /** @type {import('../../lib/reconcile.js').PayoutItem[]} */
  const items = payouts.map((p) => ({
    id: p.id,
    date: osloDay(p.arrival_date),
    amountMinor: p.amount,
    currency: p.currency.toUpperCase(),
    reference: p.id,
    detail: `${p.automatic ? 'Automatic' : 'Manual'} payout${p.statement_descriptor ? ` · ${p.statement_descriptor}` : ''}`,
  }));
  return { items, settlements, calls: budget.calls, test: key.startsWith('rk_test_') };
}

/** @returns {{ items: import('../../lib/reconcile.js').PayoutItem[], settlements: import('../../lib/settlement-voucher.js').Settlement[], bankTx: import('../../lib/reconcile.js').BankTx[] }} */
export function samplePayouts() {
  /** @type {StripeBalanceTx[]} */
  const txs = [
    { id: 'txn_1', amount: 50000, fee: 1550, net: 48450, currency: 'nok', type: 'charge', reporting_category: 'charge' },
    { id: 'txn_2', amount: 120000, fee: 3300, net: 116700, currency: 'nok', type: 'charge', reporting_category: 'charge' },
    { id: 'txn_3', amount: -20000, fee: 0, net: -20000, currency: 'nok', type: 'refund', reporting_category: 'refund' },
    { id: 'txn_4', amount: -145150, fee: 0, net: -145150, currency: 'nok', type: 'payout', reporting_category: 'payout' },
    // The payout's own row is skipped, so the parts sum to 144 900 øre.
  ];
  const settlements = [makeSettlement({ id: 'po_sample_1', date: '2026-10-07', currency: 'nok', reference: 'po_sample_1', netMinor: 145150, parts: txs.flatMap(partsForTx) })];
  return {
    items: [{ id: 'po_sample_1', date: '2026-10-07', amountMinor: 145150, currency: 'NOK', reference: 'po_sample_1', detail: 'Automatic payout · STRIPE SAMPLE' }],
    settlements,
    bankTx: [{ id: 9101, amount: 1451.5, currencyCode: 'NOK', transactionDate: '2026-10-08', description: 'STRIPE po_sample_1', paymentReference: null }],
  };
}

/**
 * @param {{ items: import('../../lib/reconcile.js').PayoutItem[], settlements: import('../../lib/settlement-voucher.js').Settlement[], bankTx: import('../../lib/reconcile.js').BankTx[], month: string, currency: string, bankId: number, isSample?: boolean, test?: boolean, excluded?: number }} s
 */
export function renderPayoutReview(s) {
  const rows = matchPayouts(s.items.filter((p) => p.currency === s.currency), s.bankTx);
  const matched = rows.filter((r) => r.match).length;
  const total = rows.reduce((t, r) => t + r.payout.amountMinor, 0);
  return html`
    ${reaiCard({
      eyebrow: 'PAYOUT RECONCILIATION',
      title: `Stripe payouts · ${s.month}`,
      badge: s.isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${matched}/${rows.length} matched`, tone: matched === rows.length && rows.length > 0 ? 'success' : 'warn' }),
      body: html`
        <div class="metric-grid">
          ${reaiMetric({ label: 'Payouts', value: String(rows.length), detail: s.excluded ? `${s.excluded} in other currencies excluded` : `${s.currency} only` })}
          ${reaiMetric({ label: 'Net payout total', value: `${formatMinor(total)} ${s.currency}`, detail: `${s.bankTx.length} pending ReAI bank rows` })}
        </div>
        ${rows.length === 0
          ? reaiCallout({ tone: 'info', body: `No paid ${s.currency} Stripe payouts arrived in ${s.month}.` })
          : html`<div class="table-wrap"><table class="data-table">
              <thead><tr><th>Arrival</th><th>Payout</th><th class="num">Amount</th><th>Bank match</th><th>Details</th></tr></thead>
              <tbody>${rows.map((r) => html`<tr><td class="mono">${r.payout.date}</td><td class="mono">${r.payout.reference}</td><td class="num">${formatMinor(r.payout.amountMinor)} ${r.payout.currency}</td><td>${reaiBadge({ text: r.status, tone: r.match ? 'success' : 'warn' })}</td><td>${r.payout.detail}</td></tr>`)}</tbody>
            </table></div>`}
      `,
    })}
    ${renderSettlementCard({
      basePath: BASE,
      brand: BRAND,
      settlements: s.settlements,
      bankId: s.bankId,
      currency: s.currency,
      foreignProvider: true,
      ...(s.isSample ? { isSample: true } : {}),
      ...(s.test ? { blockedReason: 'Test-mode payouts (rk_test_ key) are shown for checking only and cannot be booked.' } : {}),
    })}
  `;
}

/**
 * The payout review form for the Stripe page.
 * @param {Array<{ id: number, displayName: string, currencyCode: string, ledgerAccountNumber: string }>} banks
 */
export function renderPayoutForm(banks) {
  return reaiCard({
    eyebrow: 'PAYOUT SETTLEMENTS',
    title: 'Book Stripe payouts',
    body: html`
      <p class="muted-note">Lists paid Stripe payouts that arrived in a month, matches them against ReAI bank transactions and books one review voucher per payout from the balance transactions it paid out: charges, refunds, disputes and Stripe fees. The restricted key needs Read on Balance and Payouts. Keys are never stored.</p>
      <form class="stack" hx-post="${BASE}/payouts" hx-target="#stripe-payout-output" hx-swap="innerHTML">
        <div class="mapping-grid">
          <div class="field"><label for="stripe-payout-key">Stripe restricted key</label><input id="stripe-payout-key" name="stripeKey" type="password" autocomplete="off" required placeholder="rk_live_…"></div>
          <div class="field"><label for="stripe-payout-month">Arrival month</label><input id="stripe-payout-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${currentMonthIso()}" required placeholder="YYYY-MM"></div>
          <div class="field"><label for="stripe-payout-bank">ReAI bank account</label><select id="stripe-payout-bank" name="bankId"><option value="0">${banks.length > 0 ? 'Select bank account…' : 'Connect to ReAI to load banks'}</option>${banks.map((b) => html`<option value="${b.id}">${b.displayName} (${b.ledgerAccountNumber} · ${b.currencyCode})</option>`)}</select></div>
        </div>
        <div class="inline-row">
          <button type="submit" class="button primary">Review Stripe payouts</button>
          <button type="button" class="button secondary" hx-post="${BASE}/payouts-sample" hx-target="#stripe-payout-output" hx-swap="innerHTML">Load sample payouts</button>
        </div>
      </form>
      <div id="stripe-payout-output" class="stack"></div>
    `,
  });
}

/**
 * Routes /app/stripe/payouts, /payouts-sample and /settlement-voucher (POST, same-origin already checked).
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response | null>}
 */
export async function handlePayoutRoutes(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === `${BASE}/payouts-sample`) {
    const s = samplePayouts();
    return htmlResponse(renderPayoutReview({ ...s, month: '2026-10', currency: 'NOK', bankId: 0, isSample: true }));
  }
  if (pathname === `${BASE}/settlement-voucher`) return handleSettlementVoucher(request, env, { brand: BRAND, foreignProvider: true });
  if (pathname !== `${BASE}/payouts`) return null;
  try {
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
    const company = session.tenants.find((t) => t.id === session.tenantId);
    if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
    const form = await request.formData();
    const month = monthBounds(String(form.get('month') ?? '').trim()).month;
    const bankId = Number(form.get('bankId') ?? '0');
    const [fetched, bankTx] = await Promise.all([
      fetchStripePayouts(String(form.get('stripeKey') ?? '').trim(), month),
      bankId > 0 ? loadPendingBankTransactions(env, session, bankId, month) : Promise.resolve([]),
    ]);
    const excluded = fetched.items.filter((p) => p.currency !== company.currencyCode).length;
    return htmlResponse(renderPayoutReview({ items: fetched.items, settlements: fetched.settlements, bankTx, month, currency: company.currencyCode, bankId, test: fetched.test, excluded }));
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: 'Could not review Stripe payouts', body: err instanceof Error ? err.message : 'Failed.' }));
  }
}

/**
 * Loads banks for the payout form on page load (empty when not connected).
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData | null} session
 */
export async function payoutBanks(env, session) {
  if (!session || session.tenantId <= 0) return [];
  try {
    return await loadActiveBanks(env, session);
  } catch {
    return [];
  }
}
