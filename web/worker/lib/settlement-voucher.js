// @ts-check
import { readSession } from './auth.js';
import { html, htmlResponse } from './html.js';
import { HttpError } from './http.js';
import { reaiAll, reaiOrigin, reaiRequest } from './reai.js';
import { formatMinor, loadActiveBanks } from './reconcile.js';
import { reaiBadge, reaiCallout, reaiCard } from './ui.js';
import { pairVoucherRows } from './voucher-rows.js';

/**
 * Settlement vouchers for payment providers: one balanced review voucher per settlement or payout.
 *
 * A settlement is described by signed parts in integer minor units, signed by their effect on the payout:
 * customer payments are positive, refunds, chargebacks and fees are negative (a fee refund or a won
 * dispute is positive). The parts must add up to the net payout, otherwise the settlement is shown but
 * cannot be booked.
 *
 * Voucher: net payout on the chosen ReAI bank account (debit, or credit when negative), customer payments,
 * refunds and balances held at the provider on the clearing account, fees on the fee expense account with the chosen VAT treatment,
 * chargebacks and other adjustments on the adjustments account (the clearing account unless set).
 *
 * @typedef {'sales' | 'refunds' | 'chargebacks' | 'fees' | 'balance' | 'other'} SettlementKind
 *   `balance` is money held at the provider and carried between payouts (opening balance, reserve, holdback);
 *   it is booked on the clearing account like customer payments.
 * @typedef {{ kind: SettlementKind, label: string, minor: number, vatMinor?: number }} SettlementPart
 *   `vatMinor` is the VAT the provider states on a fee part (included in `minor`), shown for information.
 * @typedef {{ id: string, date: string, currency: string, reference: string, netMinor: number, parts: SettlementPart[], diffMinor: number, note?: string }} Settlement
 * @typedef {{ clearing: string, fee: string, adjustments: string }} SettlementAccounts
 * @typedef {'exempt' | 'reverse' | 'input'} FeeVatMode
 * @typedef {{ code: string, rate: number, vatType: string, amountBasis: string, reverseCharge: boolean }} VatCodeRow
 */

export const SETTLEMENT_KINDS = /** @type {const} */ (['sales', 'refunds', 'chargebacks', 'fees', 'balance', 'other']);
export const DEFAULT_SETTLEMENT_ACCOUNTS = /** @type {SettlementAccounts} */ ({ clearing: '1580', fee: '7770', adjustments: '' });
/** Settlements booked per action: 25 POSTs plus bank, account, VAT code and voucher list reads stays under 40 subrequests. */
export const MAX_SETTLEMENTS_PER_BOOKING = 25;

const OSLO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Europe/Oslo calendar day of an ISO instant, Unix seconds or a Date; '' when invalid.
 * A plain YYYY-MM-DD date is returned as is.
 * @param {unknown} value
 * @returns {string}
 */
export function osloDay(value) {
  if (typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return value;
  const t = value instanceof Date ? value.getTime() : typeof value === 'number' ? value * 1000 : Date.parse(String(value ?? ''));
  return Number.isFinite(t) ? OSLO_DAY.format(new Date(t)) : '';
}

/**
 * Converts a decimal amount in major units ("1234.50", 1234.5) to integer minor units.
 * @param {unknown} value
 * @returns {number}
 */
export function decimalToMinor(value) {
  const str = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(6) : '') : String(value ?? '').trim();
  const m = str.match(/^([+-]?)([0-9]*)(?:\.([0-9]*))?$/);
  if (!m || (!m[2] && !m[3])) return 0;
  const frac = (m[3] ?? '').padEnd(3, '0');
  const abs = Number(m[2] || '0') * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  return m[1] === '-' ? -abs : abs;
}

/**
 * Builds a settlement and computes the unexplained difference between the parts and the net payout.
 * Zero parts are dropped; parts of the same kind and label are summed.
 * @param {{ id: string, date: string, currency: string, reference?: string, netMinor: number, parts: SettlementPart[], note?: string }} input
 * @returns {Settlement}
 */
export function makeSettlement(input) {
  /** @type {Map<string, SettlementPart>} */
  const byKey = new Map();
  for (const p of input.parts) {
    const minor = Math.round(Number(p.minor) || 0);
    const vat = Math.round(Number(p.vatMinor) || 0);
    if (minor === 0 && vat === 0) continue;
    const key = `${p.kind}|${p.label}`;
    const prev = byKey.get(key);
    if (prev) {
      prev.minor += minor;
      if (vat) prev.vatMinor = (prev.vatMinor ?? 0) + vat;
    } else {
      byKey.set(key, { kind: p.kind, label: p.label, minor, ...(vat ? { vatMinor: vat } : {}) });
    }
  }
  const parts = [...byKey.values()].filter((p) => p.minor !== 0);
  const netMinor = Math.round(input.netMinor);
  return {
    id: String(input.id),
    date: input.date,
    currency: input.currency.toUpperCase(),
    reference: String(input.reference ?? input.id),
    netMinor,
    parts,
    diffMinor: netMinor - parts.reduce((s, p) => s + p.minor, 0),
    ...(input.note ? { note: input.note } : {}),
  };
}

/**
 * Totals per kind (signed by payout effect).
 * @param {Settlement} s
 */
export function settlementTotals(s) {
  /** @type {Record<SettlementKind, number>} */
  const t = { sales: 0, refunds: 0, chargebacks: 0, fees: 0, balance: 0, other: 0 };
  for (const p of s.parts) t[p.kind] += p.minor;
  return t;
}

/**
 * Signed voucher postings for one settlement (positive debit, negative credit), before row pairing.
 * @param {Settlement} s
 * @param {{ bankAccount: string, companyBankId: number, accounts: SettlementAccounts, feeVatCode: string, brand: string, statedVatOnly?: boolean }} opts
 *   `statedVatOnly` (input VAT) keeps VAT code 0 on fee parts where the provider states no VAT.
 */
export function settlementPostings(s, opts) {
  const { accounts, brand } = opts;
  const adjustments = accounts.adjustments || accounts.clearing;
  const prefix = `${brand} ${s.reference}`.slice(0, 120);
  /** @type {Array<{ accountNumber: string, companyBankId?: number, postingDate: string, currencyCode: string, amount: number, vatCode: string, description: string }>} */
  const postings = [];
  /** @param {string} accountNumber @param {number} signedMinor @param {string} vatCode @param {string} label @param {number} [companyBankId] */
  const push = (accountNumber, signedMinor, vatCode, label, companyBankId) => {
    if (signedMinor === 0) return;
    postings.push({
      accountNumber,
      ...(companyBankId ? { companyBankId } : {}),
      postingDate: s.date,
      currencyCode: s.currency,
      amount: Number((signedMinor / 100).toFixed(2)),
      vatCode,
      description: `${prefix} · ${label}`.slice(0, 200),
    });
  };
  push(opts.bankAccount, s.netMinor, '0', 'net payout', opts.companyBankId);
  for (const p of s.parts) {
    // A part that raised the payout is credited, one that lowered it is debited.
    if (p.kind === 'fees') push(accounts.fee, -p.minor, opts.statedVatOnly && !p.vatMinor ? '0' : opts.feeVatCode, p.label);
    else if (p.kind === 'sales' || p.kind === 'refunds' || p.kind === 'balance') push(accounts.clearing, -p.minor, '0', p.label);
    else push(adjustments, -p.minor, '0', p.label);
  }
  return postings;
}

/**
 * Validates a settlement received back from the browser (hidden form field).
 * @param {unknown} raw
 * @param {string} currency
 * @returns {Settlement}
 */
export function validateSettlement(raw, currency) {
  const s = /** @type {Settlement} */ (raw);
  const okParts = Array.isArray(s?.parts) && s.parts.every((p) => SETTLEMENT_KINDS.includes(p.kind) && typeof p.label === 'string' && p.label.length <= 120 && Number.isSafeInteger(p.minor));
  if (
    !s || typeof s.id !== 'string' || !s.id || s.id.length > 100 || typeof s.reference !== 'string' || s.reference.length > 100 ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(s.date)) || !okParts || !Number.isSafeInteger(s.netMinor)
  ) {
    throw new HttpError(400, 'A settlement in the booking form is invalid. Review the period again.');
  }
  if (s.currency !== currency) throw new HttpError(400, `Settlement ${s.id} is in ${s.currency}; only ${currency} settlements can be booked in this company.`);
  if (s.parts.reduce((sum, p) => sum + p.minor, 0) !== s.netMinor) throw new HttpError(400, `Settlement ${s.id} does not add up to its net payout, so it cannot be booked.`);
  if (s.netMinor === 0 && s.parts.length === 0) throw new HttpError(400, `Settlement ${s.id} has no amounts.`);
  return s;
}

/**
 * Voucher description marker used for the duplicate check.
 * @param {string} brand @param {string} id
 */
export function settlementMarker(brand, id) {
  return `${brand} settlement ${id}`.slice(0, 180);
}

/**
 * @param {string | null | undefined} description @param {string} marker
 */
function hasMarker(description, marker) {
  return typeof description === 'string' && (description === marker || description.startsWith(`${marker} `));
}

/**
 * Picks the ReAI VAT code for the fee posting.
 * @param {FeeVatMode} mode
 * @param {VatCodeRow[]} codes
 * @returns {string}
 */
export function feeVatCode(mode, codes) {
  if (mode === 'exempt') return '0';
  if (mode === 'reverse') {
    const c = codes.find((x) => x.code === '86' && x.reverseCharge && Math.abs(x.rate - 25) < 0.001);
    if (!c) throw new HttpError(400, 'ReAI VAT code 86 (services bought from abroad, 25 % reverse charge) is not available in this company.');
    return c.code;
  }
  const c = codes.find((x) => x.code === '1' && x.vatType === 'input_vat' && !x.reverseCharge && x.amountBasis === 'vat_inclusive' && Math.abs(x.rate - 25) < 0.001)
    ?? codes.find((x) => x.vatType === 'input_vat' && !x.reverseCharge && x.amountBasis === 'vat_inclusive' && Math.abs(x.rate - 25) < 0.001);
  if (!c) throw new HttpError(400, 'ReAI has no 25 % input VAT code in this company.');
  return c.code;
}

/** @param {SettlementPart[]} parts */
function partsSummary(parts) {
  return parts.map((p) => `${p.label} ${formatMinor(p.minor)}${p.vatMinor ? ` (VAT ${formatMinor(p.vatMinor)})` : ''}`).join(' · ');
}

/**
 * Card with the "Book settlement voucher" step under a reconciliation preview.
 * @param {{ basePath: string, brand: string, settlements: Settlement[], bankId: number, currency: string, isSample?: boolean, foreignProvider: boolean, note?: string, blockedReason?: string, defaults?: Partial<SettlementAccounts> }} opts
 *   `blockedReason` shows the settlements without a booking form (for example test-mode credentials).
 */
export function renderSettlementCard(opts) {
  const { basePath, brand, settlements, bankId, currency, isSample } = opts;
  const slug = basePath.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  const target = `${slug}-settlement-result`;
  const accounts = { ...DEFAULT_SETTLEMENT_ACCOUNTS, ...(opts.defaults ?? {}) };
  const bookable = settlements.filter((s) => s.diffMinor === 0 && s.currency === currency);
  const open = !opts.blockedReason && !isSample && bookable.length > 0 && bankId > 0;
  const preselected = new Set(bookable.slice(0, MAX_SETTLEMENTS_PER_BOOKING).map((s) => s.id));
  const statesVat = settlements.some((s) => s.parts.some((p) => p.kind === 'fees' && (p.vatMinor ?? 0) !== 0));
  const sum = (/** @type {Settlement} */ s, /** @type {SettlementKind[]} */ kinds) => s.parts.filter((p) => kinds.includes(p.kind)).reduce((t, p) => t + p.minor, 0);
  const table = html`<div class="table-wrap"><table class="data-table">
    <thead><tr>${open ? html`<th>Book</th>` : ''}<th>Date</th><th>Settlement</th><th class="num">Customer payments</th><th class="num">Refunds</th><th class="num">Fees</th><th class="num">Other</th><th class="num">Net payout</th><th>Status</th></tr></thead>
    <tbody>${settlements.map((s) => {
      const ok = s.diffMinor === 0 && s.currency === currency;
      return html`<tr title="${partsSummary(s.parts)}">
        ${open ? html`<td>${ok ? html`<input type="checkbox" name="pick" value="${s.id}" aria-label="Book ${s.reference}"${preselected.has(s.id) ? html` checked` : ''}>` : ''}</td>` : ''}
        <td class="mono">${s.date}</td><td class="mono">${s.reference}</td>
        <td class="num">${formatMinor(sum(s, ['sales']))}</td>
        <td class="num">${formatMinor(sum(s, ['refunds']))}</td>
        <td class="num">${formatMinor(sum(s, ['fees']))}</td>
        <td class="num">${formatMinor(sum(s, ['chargebacks', 'balance', 'other']))}</td>
        <td class="num">${formatMinor(s.netMinor)} ${s.currency}</td>
        <td>${ok ? reaiBadge({ text: 'Balanced', tone: 'success' }) : reaiBadge({ text: s.currency !== currency ? `${s.currency}, not bookable` : `Diff ${formatMinor(s.diffMinor)}`, tone: 'danger' })}${s.note ? html` <span class="muted-note">${s.note}</span>` : ''}</td>
      </tr>`;
    })}</tbody>
  </table></div>`;
  /** @type {import('./html.js').HtmlValue} */
  let action = '';
  if (opts.blockedReason) {
    action = reaiCallout({ tone: 'info', body: opts.blockedReason });
  } else if (isSample) {
    action = reaiCallout({ tone: 'info', body: `Sample settlements. Connect to ReAI, choose a bank account and review a real month to book one voucher per ${brand} settlement.` });
  } else if (settlements.length > 0 && bookable.length === 0) {
    action = reaiCallout({ tone: 'warn', body: `No ${brand} settlement in ${currency} adds up to its payout, so none can be booked.` });
  } else if (bankId <= 0) {
    action = reaiCallout({ tone: 'info', body: 'Choose the ReAI bank account that receives the payouts and review again to book settlement vouchers.' });
  }
  const form = html`<form class="stack-sm confirm-box" hx-post="${basePath}/settlement-voucher" hx-target="#${target}" hx-swap="innerHTML">
      ${table}
      <input type="hidden" name="bankId" value="${bankId}">
      <input type="hidden" name="settlementsJson" value="${JSON.stringify(bookable)}">
      <div class="mapping-grid">
        <div class="field"><label for="${slug}-clearing">Clearing account for customer payments and refunds</label><input id="${slug}-clearing" name="clearingAccount" type="text" pattern="[0-9]{4}" required value="${accounts.clearing}"></div>
        <div class="field"><label for="${slug}-fee">Fee expense account</label><input id="${slug}-fee" name="feeAccount" type="text" pattern="[0-9]{4}" required value="${accounts.fee}"></div>
        <div class="field"><label for="${slug}-adj">Chargebacks and other adjustments (blank: clearing account)</label><input id="${slug}-adj" name="adjustmentsAccount" type="text" pattern="[0-9]{4}" value="${accounts.adjustments}"></div>
        <div class="field"><label for="${slug}-vat">VAT on fees</label><select id="${slug}-vat" name="feeVat">
          <option value="exempt" selected>Exempt payment service (VAT code 0)</option>
          ${opts.foreignProvider ? html`<option value="reverse">Reverse charge, service bought from abroad (VAT code 86)</option>` : ''}
          ${statesVat ? html`<option value="input">Norwegian input VAT 25 % included in the fee</option>` : ''}
        </select></div>
      </div>
      <label class="check-row"><input type="checkbox" name="confirm" required> I checked these settlements against the ${brand} settlement reports, and the fees are withheld from the payouts rather than invoiced separately.</label>
      <div><button type="submit" class="button primary">Book selected settlements as review vouchers</button></div>
    </form>`;
  return reaiCard({
    eyebrow: 'OPTIONAL · BOOK SETTLEMENT VOUCHER',
    title: `One review voucher per ${brand} settlement`,
    badge: reaiBadge({ text: `${bookable.length}/${settlements.length} bookable`, tone: bookable.length === settlements.length && settlements.length > 0 ? 'success' : 'warn' }),
    body: html`
      <p class="muted-note">Customer payments and refunds go to the clearing account, fees to the expense account and the net payout to the ReAI bank account. Settlements already booked are skipped. At most ${MAX_SETTLEMENTS_PER_BOOKING} per booking.</p>
      ${opts.note ? html`<p class="muted-note">${opts.note}</p>` : ''}
      ${settlements.length === 0 ? reaiCallout({ tone: 'info', body: `No ${brand} settlements in this period.` }) : open ? form : html`${table}${action}`}
      <div id="${target}" class="stack-sm"></div>
    `,
  });
}

/**
 * @param {FormData} form
 * @returns {SettlementAccounts}
 */
function readAccounts(form) {
  const get = (/** @type {string} */ k) => String(form.get(k) ?? '').trim();
  const a = { clearing: get('clearingAccount'), fee: get('feeAccount'), adjustments: get('adjustmentsAccount') };
  if (!/^[0-9]{4}$/.test(a.clearing) || !/^[0-9]{4}$/.test(a.fee) || (a.adjustments && !/^[0-9]{4}$/.test(a.adjustments))) {
    throw new HttpError(400, 'Accounts must be four digits.');
  }
  if (a.fee === a.clearing) throw new HttpError(400, 'Use different accounts for fees and the clearing account.');
  return a;
}

/**
 * Checks that the accounts exist, are open for manual postings and have the right type.
 * @param {import('./types.d.ts').Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {SettlementAccounts} accounts
 * @param {string} bankAccount
 */
async function assertAccounts(env, auth, accounts, bankAccount) {
  const wanted = [...new Set([accounts.clearing, accounts.fee, accounts.adjustments].filter(Boolean))];
  const qs = new URLSearchParams({ limit: '100' });
  for (const a of wanted) qs.append('accountNumberPrefix', a);
  const options = /** @type {Array<{ number: string, accountNumber: string, type: string, restrictedToSystemUsage: boolean, subsidiaryLedger: unknown }>} */ (
    await reaiRequest(env, `/api/chart-of-accounts/accounts?${qs}`, auth)
  );
  /** @param {string} n */
  const find = (n) => options.find((o) => o.number === n && !o.subsidiaryLedger);
  for (const n of wanted) {
    if (n === bankAccount) throw new HttpError(400, `Account ${n} is the bank account. Use a separate clearing account.`);
    const o = find(n);
    if (!o) throw new HttpError(400, `Account ${n} does not exist in ReAI or belongs to a subledger.`);
    if (o.restrictedToSystemUsage) throw new HttpError(400, `Account ${n} is reserved for system postings in ReAI.`);
  }
  const fee = /** @type {{ type: string }} */ (find(accounts.fee));
  if (fee.type !== 'expense' && fee.type !== 'cost_of_goods_sold') throw new HttpError(400, `Fee account ${accounts.fee} must be an expense account.`);
  const clearing = /** @type {{ type: string }} */ (find(accounts.clearing));
  if (clearing.type !== 'asset' && clearing.type !== 'liability') throw new HttpError(400, `Clearing account ${accounts.clearing} must be an asset or liability account.`);
}

/**
 * Handles POST <basePath>/settlement-voucher: books the selected settlements as review vouchers.
 * Subrequests: bank list, account check, VAT codes (only for a VAT treatment other than exempt),
 * manual vouchers in the date range (1 page per 200) and one POST per settlement not yet booked.
 * @param {Request} request
 * @param {import('./types.d.ts').Env} env
 * @param {{ brand: string, foreignProvider: boolean }} cfg
 * @returns {Promise<Response>}
 */
export async function handleSettlementVoucher(request, env, cfg) {
  try {
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
    const company = session.tenants.find((t) => t.id === session.tenantId);
    if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
    const form = await request.formData();
    if (form.get('confirm') !== 'on') throw new HttpError(400, 'Confirm that you checked the settlements first.');
    const accounts = readAccounts(form);
    const modeRaw = String(form.get('feeVat') ?? 'exempt');
    const mode = /** @type {FeeVatMode} */ (modeRaw === 'reverse' && cfg.foreignProvider ? 'reverse' : modeRaw === 'input' ? 'input' : 'exempt');
    const bankId = Number(form.get('bankId') ?? '0');
    let all;
    try {
      all = /** @type {unknown[]} */ (JSON.parse(String(form.get('settlementsJson') ?? '[]')));
    } catch {
      throw new HttpError(400, 'The booking form is invalid. Review the period again.');
    }
    const picked = new Set(form.getAll('pick').map(String));
    const settlements = (Array.isArray(all) ? all : []).map((x) => validateSettlement(x, company.currencyCode)).filter((s) => picked.has(s.id));
    if (settlements.length === 0) throw new HttpError(400, 'Select at least one settlement.');
    if (settlements.length > MAX_SETTLEMENTS_PER_BOOKING) throw new HttpError(400, `Select at most ${MAX_SETTLEMENTS_PER_BOOKING} settlements per booking.`);
    if (new Set(settlements.map((s) => s.id)).size !== settlements.length) throw new HttpError(400, 'The same settlement is listed twice.');
    const auth = { token: session.accessToken, tenantId: company.id };
    const dates = settlements.map((s) => s.date).sort();
    const [banks, codes, existing] = await Promise.all([
      loadActiveBanks(env, session),
      mode === 'exempt' ? Promise.resolve(/** @type {VatCodeRow[]} */ ([])) : /** @type {Promise<VatCodeRow[]>} */ (reaiRequest(env, '/api/vat-codes', auth)),
      /** @type {Promise<Array<{ id: number, number: string, description?: string | null }>>} */ (
        reaiAll(env, '/api/vouchers', { ...auth, query: { startDate: dates[0] ?? '', endDate: dates.at(-1) ?? '', voucherType: 'manual' }, maxPages: 10 })
      ),
    ]);
    const bank = banks.find((b) => b.id === bankId);
    if (!bank) throw new HttpError(400, 'Select an active ReAI bank account in the company currency.');
    await assertAccounts(env, auth, accounts, bank.ledgerAccountNumber);
    const vatCode = feeVatCode(mode, codes);
    /** @type {Array<{ s: Settlement, status: 'created' | 'duplicate' | 'failed', id?: number, number?: string, error?: string }>} */
    const results = [];
    for (const s of settlements) {
      const marker = settlementMarker(cfg.brand, s.id);
      const dup = existing.find((v) => hasMarker(v.description, marker));
      if (dup) {
        results.push({ s, status: 'duplicate', id: dup.id, number: dup.number });
        continue;
      }
      try {
        const postings = settlementPostings(s, { bankAccount: bank.ledgerAccountNumber, companyBankId: bank.id, accounts, feeVatCode: vatCode, brand: cfg.brand, statedVatOnly: mode === 'input' });
        const created = /** @type {{ id: number, number: string }} */ (await reaiRequest(env, '/api/manual-vouchers', {
          ...auth,
          method: 'POST',
          body: {
            date: s.date,
            description: `${marker}${s.reference !== s.id ? ` ${s.reference}` : ''}`.slice(0, 250),
            reviewReason: `${cfg.brand} settlement imported via apps.reai.no. Check it against the ${cfg.brand} settlement report and the fee VAT treatment before approving.`,
            postings: pairVoucherRows(postings),
          },
        }));
        results.push({ s, status: 'created', id: created.id, number: created.number });
      } catch (err) {
        results.push({ s, status: 'failed', error: err instanceof Error ? err.message : 'Failed.' });
        if (err instanceof HttpError && (err.status === 401 || err.status === 403)) break;
      }
    }
    return htmlResponse(renderBookingResults(env, company.id, results));
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `Could not book ${cfg.brand} settlements`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
}

/**
 * @param {import('./types.d.ts').Env} env
 * @param {number} tenantId
 * @param {Array<{ s: Settlement, status: 'created' | 'duplicate' | 'failed', id?: number, number?: string, error?: string }>} results
 */
function renderBookingResults(env, tenantId, results) {
  const created = results.filter((r) => r.status === 'created').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const tone = failed > 0 ? 'warn' : 'success';
  const link = (/** @type {{ id?: number, number?: string }} */ r) => html`<a href="${reaiOrigin(env)}/voucher/${r.id}?tenantId=${tenantId}" target="_blank" rel="noopener">${r.number} ↗</a>`;
  return reaiCallout({
    tone,
    title: `Created ${created} review voucher${created === 1 ? '' : 's'}`,
    body: html`<ul>${results.map((r) => html`<li><span class="mono">${r.s.date} ${r.s.reference}</span>: ${
      r.status === 'created' ? html`created ${link(r)}` : r.status === 'duplicate' ? html`already booked as ${link(r)}, skipped` : html`failed: ${r.error ?? ''}`
    }</li>`)}</ul>Match the bank postings to the bank feed in ReAI bank reconciliation.`,
  });
}
