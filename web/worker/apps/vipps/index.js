// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiRequest } from '../../lib/reai.js';
import {
  csvAttachment,
  currentMonthIso,
  formatMinor,
  loadActiveBanks,
  loadPendingBankTransactions,
  matchPayouts,
  monthBounds,
} from '../../lib/reconcile.js';
import { handleSettlementVoucher, makeSettlement, renderSettlementCard } from '../../lib/settlement-voucher.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

const CFG = {
  brand: 'Vipps',
  title: 'Vipps Reconcile',
  lead: 'Compare Vipps MobilePay scheduled payouts against pending ReAI bank transactions for one month, export a CSV report and optionally book each payout as a review voucher. Uses ReAI accounting partner access — works for both ePayment/Recurring and Vippsnummer sales units without copying API keys.',
};

const API = 'https://api.vipps.no';
const SYSTEM_HEADERS = {
  accept: 'application/json',
  'vipps-system-name': 'reai-apps',
  'vipps-system-version': '2.0.0',
};
/** Provider calls allowed per review (token + ledger lookup + one funds report per ledger date, plus extra pages). */
const MAX_PROVIDER_CALLS = 45;
/** Maximum pages fetched from GET /settlement/v1/ledgers when discovering all ledgers without a handle filter. */
const MAX_LEDGER_PAGES = 10;
/** Parallel per-date funds requests. */
const CONCURRENCY = 6;
const OSLO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * @typedef {{ clientId: string, clientSecret: string }} PartnerCredentials
 * @typedef {{ scheme?: string, id?: string }} VippsOrganization
 * @typedef {{ name?: string, recipientHandle?: string, businessIdentifier?: VippsOrganization }} VippsSalesUnit
 * @typedef {{
 *   ledgerId: string,
 *   currency?: string,
 *   payoutBankAccount?: { scheme?: string, id?: string },
 *   owner?: VippsOrganization,
 *   settlesForRecipientHandles?: string[],
 *   salesUnits?: VippsSalesUnit[],
 * }} VippsLedger
 * @typedef {{ countryCode: 'NO' | 'DK' | 'FI', scheme: string, primaryOrgId: string, companyName: string, ids: Set<string> }} CompanyOrgScope
 * @typedef {{ id: number, displayName: string, bban?: string, currencyCode: string, ledgerAccountNumber: string }} ActiveBank
 */

/** @type {{ clientId: string, token: string, expiresAt: number } | null} */
let cachedPartnerToken = null;

/**
 * Reads ReAI's Vipps accounting partner credentials from Worker secrets.
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {PartnerCredentials | null}
 */
export function partnerCredentials(env) {
  const clientId = (env.VIPPS_ACCOUNTING_CLIENT_ID ?? '').trim();
  const clientSecret = (env.VIPPS_ACCOUNTING_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/**
 * @param {string} raw
 * @param {'NO' | 'DK' | 'FI'} countryCode
 * @returns {string}
 */
function normalizeOrgId(raw, countryCode) {
  const compact = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!compact) return '';
  if (countryCode === 'NO') {
    const stripped = compact.replace(/^NO/i, '').replace(/MVA$/i, '').replace(/[^0-9]/g, '');
    return /^[0-9]{9}$/.test(stripped) ? stripped : '';
  }
  if (countryCode === 'DK') {
    const stripped = compact.replace(/^DK/i, '').replace(/[^0-9]/g, '');
    return /^[0-9]{8}$/.test(stripped) ? stripped : '';
  }
  // Finnish Business ID (Y-tunnus): 7 digits, optional hyphen, 1 check digit.
  const fi = compact.replace(/^FI/i, '').replace(/[^0-9]/g, '');
  return /^[0-9]{8}$/.test(fi) ? `${fi.slice(0, 7)}-${fi.slice(7)}` : '';
}

/**
 * Extracts the verified organization scope for the connected ReAI company.
 * Fails closed when the ReAI company has no valid NO/DK/FI organization number.
 * @param {import('../../lib/types.d.ts').CompanySettings} settings
 * @returns {CompanyOrgScope}
 */
export function companyOrgScope(settings) {
  const countryRaw = String(settings?.company?.countryCode ?? 'NO').trim().toUpperCase();
  if (countryRaw !== 'NO' && countryRaw !== 'DK' && countryRaw !== 'FI') {
    throw new HttpError(400, `Vipps MobilePay accounting partner access supports Norwegian, Danish and Finnish companies (this company is ${countryRaw || 'unknown'}).`);
  }
  /** @type {'NO' | 'DK' | 'FI'} */
  const countryCode = countryRaw;
  const scheme = countryCode === 'NO' ? 'business:NO:ORG' : countryCode === 'DK' ? 'business:DK:CVR' : 'business:FI:Y-tunnus';
  const primaryOrgId = normalizeOrgId(settings?.company?.organizationNumber ?? '', countryCode);
  if (!primaryOrgId) {
    throw new HttpError(400, 'The selected ReAI company has no valid organization number, so Vipps ledgers cannot be matched safely.');
  }
  const ids = new Set([primaryOrgId]);
  if (Array.isArray(settings?.company?.subEntities)) {
    for (const sub of settings.company.subEntities) {
      const subId = normalizeOrgId(sub?.organizationNumber ?? '', countryCode);
      if (subId) ids.add(subId);
    }
  }
  return {
    countryCode,
    scheme,
    primaryOrgId,
    companyName: String(settings?.company?.name ?? '').trim() || 'your ReAI company',
    ids,
  };
}

/**
 * @param {VippsOrganization | undefined} org
 * @param {CompanyOrgScope} scope
 * @returns {boolean}
 */
function orgMatchesScope(org, scope) {
  if (!org || typeof org.scheme !== 'string' || typeof org.id !== 'string') return false;
  if (org.scheme.trim().toLowerCase() !== scope.scheme.toLowerCase()) return false;
  const normalized = normalizeOrgId(org.id, scope.countryCode);
  return Boolean(normalized) && scope.ids.has(normalized);
}

/**
 * Strict tenant isolation check: verifies that a Vipps ledger belongs to the authenticated ReAI company.
 * @param {VippsLedger} ledger
 * @param {CompanyOrgScope} scope
 * @returns {boolean}
 */
export function ledgerBelongsToCompany(ledger, scope) {
  if (!ledger || typeof ledger.ledgerId !== 'string' || !ledger.ledgerId.trim()) return false;
  const units = Array.isArray(ledger.salesUnits) ? ledger.salesUnits : [];
  if (ledger.owner && (ledger.owner.scheme || ledger.owner.id)) {
    if (!orgMatchesScope(ledger.owner, scope)) return false;
    for (const u of units) {
      if (u?.businessIdentifier && (u.businessIdentifier.scheme || u.businessIdentifier.id)) {
        if (!orgMatchesScope(u.businessIdentifier, scope)) return false;
      }
    }
    return true;
  }
  return units.length > 0 && units.every((u) => orgMatchesScope(u?.businessIdentifier, scope));
}

/**
 * Normalizes an optional user-supplied Vippsnummer, MyShop number or MSN into Report API
 * `settlesForRecipientHandles` query candidates.
 * @param {string} raw
 * @param {'NO' | 'DK' | 'FI'} countryCode
 * @returns {string[]}
 */
export function normalizeSalesUnitQueries(raw, countryCode) {
  const trimmed = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!trimmed) return [];
  const prefixed = trimmed.match(/^(api|NO|DK|FI):([0-9]{4,12})$/i);
  if (prefixed && prefixed[1] && prefixed[2]) {
    const prefix = prefixed[1].toLowerCase() === 'api' ? 'api' : prefixed[1].toUpperCase();
    return [`${prefix}:${prefixed[2]}`];
  }
  if (/^[0-9]{4,12}$/.test(trimmed)) {
    return [`${countryCode}:${trimmed}`, `api:${trimmed}`];
  }
  throw new HttpError(400, 'Enter digits only for a Vipps number or MSN, or a handle like NO:123456 or api:123456.');
}

/**
 * Primary recipient handle for O(1) ledger re-lookup on review.
 * @param {VippsLedger} ledger
 * @returns {string}
 */
export function ledgerPrimaryHandle(ledger) {
  const fromUnit = (ledger.salesUnits ?? []).map((u) => String(u?.recipientHandle ?? '').trim()).find(Boolean);
  if (fromUnit) return fromUnit;
  return (ledger.settlesForRecipientHandles ?? []).map((h) => String(h ?? '').trim()).find(Boolean) ?? '';
}

/**
 * Human-readable sales unit label for dropdowns and payout details.
 * @param {VippsLedger} ledger
 * @returns {string}
 */
export function ledgerDisplayName(ledger) {
  const unitNames = [...new Set((ledger.salesUnits ?? []).map((u) => String(u?.name ?? '').trim()).filter(Boolean))];
  const handles = [...new Set([
    ...(ledger.salesUnits ?? []).map((u) => String(u?.recipientHandle ?? '').trim()),
    ...(ledger.settlesForRecipientHandles ?? []).map((h) => String(h ?? '').trim()),
  ].filter(Boolean))];
  const namePart = unitNames.length > 0 ? unitNames.join(', ') : `Ledger ${ledger.ledgerId}`;
  const handlePart = handles.length > 0 ? ` (${handles.join(', ')})` : '';
  return `${namePart}${handlePart}`;
}

/**
 * Dropdown label including currency and payout bank account when present.
 * @param {VippsLedger} ledger
 * @returns {string}
 */
function ledgerOptionLabel(ledger) {
  const parts = [ledgerDisplayName(ledger)];
  if (ledger.currency) parts.push(String(ledger.currency).toUpperCase());
  const bankId = String(ledger.payoutBankAccount?.id ?? '').trim();
  if (bankId) parts.push(`payout to ${bankId}`);
  return parts.join(' · ');
}

/**
 * Encodes a ledger selection into a single form value (`ledgerId|primaryHandle`).
 * @param {VippsLedger} ledger
 * @returns {string}
 */
function encodeLedgerChoice(ledger) {
  return `${ledger.ledgerId}|${ledgerPrimaryHandle(ledger)}`;
}

/**
 * Decodes a form ledger choice (`ledgerId|primaryHandle`).
 * @param {string} raw
 * @returns {{ ledgerId: string, handle: string }}
 */
function decodeLedgerChoice(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ledgerId: '', handle: '' };
  const sep = trimmed.indexOf('|');
  if (sep < 0) return { ledgerId: trimmed, handle: '' };
  return { ledgerId: trimmed.slice(0, sep).trim(), handle: trimmed.slice(sep + 1).trim() };
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @param {{ calls: number }} budget
 * @param {typeof fetch} fetchImpl
 */
async function providerJson(url, init, budget, fetchImpl) {
  budget.calls += 1;
  if (budget.calls > MAX_PROVIDER_CALLS) {
    throw new HttpError(400, 'This month has too many Vipps report pages to review in one go. Contact Vipps MobilePay to raise the page size for the ledger, or use the settlement report in the business portal.');
  }
  const res = await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(25_000) });
  if (res.status >= 300 && res.status < 400) {
    throw new HttpError(502, 'Vipps returned an unexpected redirect.');
  }
  if (res.status === 429) {
    throw new HttpError(400, 'Vipps MobilePay is rate limiting requests. Wait a minute and try again.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, ok: res.ok, data };
}

/**
 * Exchanges ReAI's accounting partner keys for a short-lived Bearer JWT via POST /miami/v1/token.
 * Docs: https://developer.vippsmobilepay.com/docs/APIs/report-api/report-api-quick-start/
 * @param {PartnerCredentials} creds
 * @param {{ calls: number }} budget
 * @param {typeof fetch} fetchImpl
 * @param {{ forceRefresh?: boolean, now?: number }} [opts]
 * @returns {Promise<{ token: string, fromCache: boolean }>}
 */
async function fetchPartnerToken(creds, budget, fetchImpl, opts = {}) {
  const now = opts.now ?? Date.now();
  const useCache = fetchImpl === fetch;
  if (
    useCache &&
    !opts.forceRefresh &&
    cachedPartnerToken &&
    cachedPartnerToken.clientId === creds.clientId &&
    cachedPartnerToken.expiresAt - 60_000 > now
  ) {
    return { token: cachedPartnerToken.token, fromCache: true };
  }
  const basic = btoa(`${creds.clientId}:${creds.clientSecret}`);
  const tokRes = await providerJson(
    `${API}/miami/v1/token`,
    {
      method: 'POST',
      headers: {
        ...SYSTEM_HEADERS,
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      },
      body: 'grant_type=client_credentials',
    },
    budget,
    fetchImpl,
  );
  if (!tokRes.ok || typeof tokRes.data?.access_token !== 'string' || !tokRes.data.access_token) {
    throw new HttpError(502, 'Vipps MobilePay rejected ReAI accounting partner authentication.');
  }
  const token = tokRes.data.access_token;
  const expiresIn = Number(tokRes.data.expires_in);
  if (useCache) {
    cachedPartnerToken = {
      clientId: creds.clientId,
      token,
      expiresAt: now + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 900_000),
    };
  }
  return { token, fromCache: false };
}

/**
 * Lists authorized Vipps ledgers belonging to the connected ReAI company.
 * Always filters strictly on `owner` / `salesUnits[].businessIdentifier` matching `scope`.
 * @param {PartnerCredentials} creds
 * @param {CompanyOrgScope} scope
 * @param {{ salesUnit?: string, budget?: { calls: number }, fetchImpl?: typeof fetch, now?: number }} [opts]
 * @returns {Promise<{ ledgers: VippsLedger[], token: string, truncated: boolean }>}
 */
export async function listCompanyLedgers(creds, scope, opts = {}) {
  const budget = opts.budget ?? { calls: 0 };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  const handles = opts.salesUnit ? normalizeSalesUnitQueries(opts.salesUnit, scope.countryCode) : [];

  let { token, fromCache } = await fetchPartnerToken(creds, budget, fetchImpl, { now });

  /**
   * @param {string} url
   */
  const getLedgersPage = async (url) => {
    let res = await providerJson(url, { headers: { ...SYSTEM_HEADERS, authorization: `Bearer ${token}` } }, budget, fetchImpl);
    if (res.status === 401 && fromCache) {
      cachedPartnerToken = null;
      ({ token, fromCache } = await fetchPartnerToken(creds, budget, fetchImpl, { forceRefresh: true, now }));
      res = await providerJson(url, { headers: { ...SYSTEM_HEADERS, authorization: `Bearer ${token}` } }, budget, fetchImpl);
    }
    if (!res.ok) {
      throw new HttpError(res.status === 401 || res.status === 403 ? 502 : 400, `Vipps ledger lookup failed (HTTP ${res.status}).`);
    }
    return res;
  };

  /** @type {Map<string, VippsLedger>} */
  const matched = new Map();
  let truncated = false;

  if (handles.length > 0) {
    for (const handle of handles) {
      let cursor = '';
      for (let page = 0; page < 3; page++) {
        // Per OpenAPI spec, when paginating with cursor no other query parameters are sent.
        const q = cursor
          ? `?cursor=${encodeURIComponent(cursor)}`
          : `?settlesForRecipientHandles=${encodeURIComponent(handle)}`;
        const lRes = await getLedgersPage(`${API}/settlement/v1/ledgers${q}`);
        const items = /** @type {VippsLedger[]} */ (Array.isArray(lRes.data?.items) ? lRes.data.items : []);
        for (const ledger of items) {
          if (ledgerBelongsToCompany(ledger, scope)) {
            matched.set(ledger.ledgerId, ledger);
          }
        }
        cursor = typeof lRes.data?.cursor === 'string' ? lRes.data.cursor : '';
        if (!cursor) break;
      }
      if (matched.size > 0) break;
    }
  } else {
    let cursor = '';
    for (let page = 0; page < MAX_LEDGER_PAGES; page++) {
      const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const lRes = await getLedgersPage(`${API}/settlement/v1/ledgers${q}`);
      const items = /** @type {VippsLedger[]} */ (Array.isArray(lRes.data?.items) ? lRes.data.items : []);
      for (const ledger of items) {
        if (ledgerBelongsToCompany(ledger, scope)) {
          matched.set(ledger.ledgerId, ledger);
        }
      }
      cursor = typeof lRes.data?.cursor === 'string' ? lRes.data.cursor : '';
      if (!cursor) break;
      if (page === MAX_LEDGER_PAGES - 1) truncated = true;
    }
  }

  const ledgers = [...matched.values()].sort((a, b) => ledgerDisplayName(a).localeCompare(ledgerDisplayName(b)));
  return { ledgers, token, truncated };
}

/**
 * Lists every date (YYYY-MM-DD) in [start, end) that is not after today in Europe/Oslo.
 * @param {string} start
 * @param {string} end
 * @param {number} [now]
 */
export function ledgerDates(start, end, now = Date.now()) {
  const today = OSLO_DAY.format(new Date(now));
  const out = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t < Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day > today) break;
    out.push(day);
  }
  return out;
}

/** Entry types that move disputed captures on the funds ledger (older data, entry types page). */
const DISPUTE_ENTRIES = new Set(['retained-disputed-capture', 'returned-disputed-capture']);

/**
 * Builds one settlement per `payout-scheduled` entry. A payout covers one or more complete ledger dates and
 * its entry is the last one of its date (https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/settlement-process/),
 * so the entries since the previous payout make it up. The balance before the group and the balance left
 * after the payout (rolling reserve, negative carry-over) close the sum:
 * balanceBefore + entries + payout amount = balanceAfter.
 * @param {Array<{ ledgerId: string, currency?: string, days: Array<{ day: string, items: any[] }> }>} ledgers
 * @returns {import('../../lib/settlement-voucher.js').Settlement[]}
 */
export function vippsSettlements(ledgers) {
  /** @type {import('../../lib/settlement-voucher.js').Settlement[]} */
  const out = [];
  for (const ledger of ledgers) {
    /** @type {import('../../lib/settlement-voucher.js').SettlementPart[]} */
    let parts = [];
    /** @type {number | null} */
    let opening = null;
    for (const { items } of [...ledger.days].sort((a, b) => a.day.localeCompare(b.day))) {
      for (const e of items) {
        const amount = Number.isInteger(e?.amount) ? e.amount : 0;
        if (opening === null) opening = Number.isInteger(e?.balanceBefore) ? e.balanceBefore : 0;
        const type = String(e?.entryType ?? '');
        if (type === 'payout-scheduled') {
          out.push(makeSettlement({
            id: String(e.pspReference ?? `${ledger.ledgerId}:${e.ledgerDate}`).slice(0, 100),
            date: String(e.ledgerDate ?? '').slice(0, 10),
            currency: String(e.currency ?? ledger.currency ?? ''),
            reference: String(e.reference || e.pspReference || '').slice(0, 100),
            netMinor: -amount,
            parts: [
              { kind: 'balance', label: 'Balance at Vipps before', minor: opening ?? 0 },
              ...parts,
              { kind: 'balance', label: 'Balance kept at Vipps', minor: -(Number.isInteger(e.balanceAfter) ? e.balanceAfter : 0) },
            ],
          }));
          parts = [];
          opening = null;
          continue;
        }
        if (type === 'capture') parts.push({ kind: 'sales', label: 'Captures', minor: amount });
        else if (type === 'refund') parts.push({ kind: 'refunds', label: 'Refunds', minor: amount });
        else if (type === 'fees-retained') parts.push({ kind: 'fees', label: 'Vipps fees', minor: amount });
        else if (DISPUTE_ENTRIES.has(type)) parts.push({ kind: 'chargebacks', label: 'Disputes', minor: amount });
        else parts.push({ kind: 'other', label: type || 'Other entries', minor: amount });
      }
    }
  }
  return out;
}

/**
 * Fetches scheduled payouts from the Report API v2 for one month using ReAI accounting partner credentials.
 * Docs: https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/fetching-report-data/
 * Calls: POST /miami/v1/token, GET /settlement/v1/ledgers (verified against company org number),
 * then GET /report/v2/ledgers/{id}/funds/dates/{date} once per ledger date, following `cursor` while `hasMore`.
 * @param {PartnerCredentials} creds
 * @param {CompanyOrgScope} scope
 * @param {{ ledgerId?: string, handle?: string, salesUnit?: string }} selection
 * @param {string} start
 * @param {string} end
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [now]
 * @returns {Promise<{
 *   needsSelection?: boolean,
 *   ledgers: VippsLedger[],
 *   ledger: VippsLedger | null,
 *   payouts: import('../../lib/reconcile.js').PayoutItem[],
 *   settlements: import('../../lib/settlement-voucher.js').Settlement[],
 *   openDates: number,
 *   calls: number,
 * }>}
 */
export async function fetchVippsPayouts(creds, scope, selection, start, end, fetchImpl = fetch, now = Date.now()) {
  const budget = { calls: 0 };
  const lookupHint = (selection.salesUnit ?? '').trim() || (selection.handle ?? '').trim();
  const { ledgers: found, token, truncated } = await listCompanyLedgers(creds, scope, {
    salesUnit: lookupHint,
    budget,
    fetchImpl,
    now,
  });

  let candidates = found;
  if (selection.ledgerId) {
    candidates = found.filter((l) => l.ledgerId === selection.ledgerId);
  }

  if (candidates.length === 0) {
    const filterNote = lookupHint ? ` matching ${lookupHint}` : '';
    const extraHint = truncated && !lookupHint
      ? ' If you already granted access, enter the Vipps number or MSN in the optional sales unit field to look it up directly.'
      : '';
    throw new HttpError(
      400,
      `No authorized Vipps ledger found for ${scope.companyName} (${scope.primaryOrgId})${filterNote}. In portal.vippsmobilepay.com, open Reports → Accounting partners → Edit partner access and grant ReAI access to your sales unit.${extraHint}`,
    );
  }

  if (candidates.length > 1) {
    return {
      needsSelection: true,
      ledgers: candidates,
      ledger: null,
      payouts: [],
      settlements: [],
      openDates: 0,
      calls: budget.calls,
    };
  }

  const ledger = candidates[0];
  if (!ledger) {
    throw new HttpError(400, 'No authorized Vipps ledger was selected.');
  }

  const authHeaders = { ...SYSTEM_HEADERS, authorization: `Bearer ${token}` };
  const ledgerName = ledgerDisplayName(ledger);
  const dates = ledgerDates(start, end, now);
  /** @type {import('../../lib/reconcile.js').PayoutItem[]} */
  const payouts = [];
  let openDates = 0;
  /** @type {Array<{ day: string, items: any[] }>} */
  const ledgerDayItems = [];

  /** @param {string} day */
  const runDay = async (day) => {
    /** @type {any[]} */
    const dayItems = [];
    ledgerDayItems.push({ day, items: dayItems });
    let c = '';
    for (let p = 0; p < 20; p++) {
      const q = c ? `?cursor=${encodeURIComponent(c)}` : '';
      const r = await providerJson(
        `${API}/report/v2/ledgers/${encodeURIComponent(ledger.ledgerId)}/funds/dates/${day}${q}`,
        { headers: authHeaders },
        budget,
        fetchImpl,
      );
      if (r.status === 404) {
        throw new HttpError(400, `Vipps MobilePay denied access to ledger ${ledger.ledgerId}. Check that ReAI still has accounting partner access in portal.vippsmobilepay.com.`);
      }
      if (!r.ok) throw new HttpError(400, `Vipps report failed for ${day} (HTTP ${r.status}).`);
      if (r.data?.tryLater) openDates += 1;
      for (const row of Array.isArray(r.data?.items) ? r.data.items : []) {
        dayItems.push(row);
        // payout-scheduled lowers the ledger balance, so its amount is negative (minor units).
        if (row.entryType === 'payout-scheduled' && Number.isInteger(row.amount) && row.amount < 0) {
          payouts.push({
            id: String(row.pspReference ?? `${ledger.ledgerId}:${row.ledgerDate}`),
            date: String(row.ledgerDate ?? day).slice(0, 10),
            amountMinor: -row.amount,
            currency: String(row.currency ?? ledger.currency ?? '').toUpperCase(),
            reference: String(row.reference || row.pspReference || ''),
            detail: `${ledgerName} · payout ${String(row.pspReference ?? '')}`,
          });
        }
      }
      c = r.data?.hasMore && typeof r.data?.cursor === 'string' && r.data.cursor ? r.data.cursor : '';
      if (!c) return;
    }
  };

  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, dates.length) }, async () => {
    while (next < dates.length) {
      const day = dates[next++];
      if (day) await runDay(day);
    }
  }));

  payouts.sort((a, b) => a.date.localeCompare(b.date));
  const settlements = vippsSettlements([{ ledgerId: ledger.ledgerId, ...(ledger.currency ? { currency: ledger.currency } : {}), days: ledgerDayItems }])
    .filter((x) => x.date >= start && x.date < end)
    .sort((a, b) => a.date.localeCompare(b.date));

  return { ledgers: [ledger], ledger, payouts, settlements, openDates, calls: budget.calls };
}

/**
 * Picks a ReAI bank account matching a Vipps ledger's `payoutBankAccount.id` (BBAN) when unambiguous.
 * @param {ActiveBank[]} banks
 * @param {VippsLedger | undefined} ledger
 * @returns {number}
 */
export function matchDefaultBankId(banks, ledger) {
  const bbanDigits = String(ledger?.payoutBankAccount?.id ?? '').replace(/[^0-9]/g, '');
  if (!bbanDigits) return 0;
  const matches = banks.filter((b) => String(b.bban ?? '').replace(/[^0-9]/g, '') === bbanDigits);
  return matches.length === 1 && matches[0] ? matches[0].id : 0;
}

/**
 * @returns {{ payouts: import('../../lib/reconcile.js').PayoutItem[], bankTx: import('../../lib/reconcile.js').BankTx[], month: string, currency: string, settlements: import('../../lib/settlement-voucher.js').Settlement[] }}
 */
function sampleData() {
  const month = '2026-10';
  /** @type {import('../../lib/reconcile.js').PayoutItem[]} */
  const payouts = [
    { id: '453243-2000001', date: '2026-10-05', amountMinor: 1482000, currency: 'NOK', reference: 'Utb. 2000001 Vippsnr 654321', detail: 'Sample Shop (NO:654321) · payout 453243-2000001' },
    { id: '453243-2000002', date: '2026-10-14', amountMinor: 964500, currency: 'NOK', reference: 'Utb. 2000002 Vippsnr 654321', detail: 'Sample Shop (NO:654321) · payout 453243-2000002' },
    { id: '453243-2000003', date: '2026-10-27', amountMinor: 712000, currency: 'NOK', reference: 'Utb. 2000003 Vippsnr 654321', detail: 'Sample Shop (NO:654321) · payout 453243-2000003 (pending settlement)' },
  ];
  /** @type {import('../../lib/reconcile.js').BankTx[]} */
  const bankTx = [
    { id: 9001, amount: 14820.0, currencyCode: 'NOK', transactionDate: '2026-10-07', description: 'Utb. 2000001 Vippsnr 654321', paymentReference: 'Utb. 2000001 Vippsnr 654321' },
    { id: 9002, amount: 9645.0, currencyCode: 'NOK', transactionDate: '2026-10-16', description: 'Vipps oppgjør', paymentReference: null },
  ];
  const settlements = vippsSettlements([{ ledgerId: '453243', currency: 'NOK', days: [
    { day: '2026-10-05', items: [
      { entryType: 'capture', amount: 1000000, balanceBefore: 0, balanceAfter: 1000000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'a' },
      { entryType: 'capture', amount: 520000, balanceBefore: 1000000, balanceAfter: 1520000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'b' },
      { entryType: 'refund', amount: -12000, balanceBefore: 1520000, balanceAfter: 1508000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'c' },
      { entryType: 'fees-retained', amount: -26000, balanceBefore: 1508000, balanceAfter: 1482000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'd' },
      { entryType: 'payout-scheduled', amount: -1482000, balanceBefore: 1482000, balanceAfter: 0, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: '453243-2000001', reference: 'Utb. 2000001 Vippsnr 654321' },
    ] },
  ] }]);
  return { payouts, bankTx, month, currency: 'NOK', settlements };
}

/**
 * Loads connected ReAI banks, company org scope and authorized Vipps ledgers for the workspace form.
 * @param {import('../../lib/types.d.ts').Env} env
 * @param {import('../../lib/types.d.ts').SessionData | null} session
 */
async function loadWorkspaceState(env, session) {
  /** @type {{ connected: boolean, tenantId: number, banks: ActiveBank[], ledgers: VippsLedger[], selectedBankId: number, orgId: string, companyName: string, truncated: boolean, notice: string, error: string }} */
  const state = {
    connected: Boolean(session && session.tenantId > 0),
    tenantId: session && session.tenantId > 0 ? session.tenantId : 0,
    banks: [],
    ledgers: [],
    selectedBankId: 0,
    orgId: '',
    companyName: '',
    truncated: false,
    notice: '',
    error: '',
  };
  if (!session || session.tenantId <= 0) return state;

  const creds = partnerCredentials(env);
  try {
    const [banks, settings] = await Promise.all([
      loadActiveBanks(env, session),
      /** @type {Promise<import('../../lib/types.d.ts').CompanySettings>} */ (
        reaiRequest(env, '/api/company-settings', { token: session.accessToken, tenantId: session.tenantId })
      ),
    ]);
    state.banks = banks;
    const scope = companyOrgScope(settings);
    state.orgId = scope.primaryOrgId;
    state.companyName = scope.companyName;

    if (!creds) {
      state.notice = 'Vipps accounting partner secrets are not configured in this environment.';
      return state;
    }

    const { ledgers, truncated } = await listCompanyLedgers(creds, scope);
    state.ledgers = ledgers;
    state.truncated = truncated;
    state.selectedBankId = matchDefaultBankId(banks, ledgers[0]);
  } catch (err) {
    state.error = err instanceof Error ? err.message : 'Could not load Vipps sales units.';
  }
  return state;
}

/**
 * Renders the main review workspace card (`#vipps-workspace`).
 * @param {{ connected: boolean, tenantId: number, banks: ActiveBank[], ledgers: VippsLedger[], selectedBankId: number, orgId: string, companyName: string, truncated: boolean, notice: string, error: string }} state
 * @param {string} defaultMonth
 */
function renderWorkspaceCard(state, defaultMonth) {
  const basePath = '/app/vipps';
  const badge = !state.connected
    ? reaiBadge({ text: 'Connect ReAI first', tone: 'neutral' })
    : state.error
      ? reaiBadge({ text: 'Check connection', tone: 'danger' })
      : state.ledgers.length > 0
        ? reaiBadge({ text: `${state.ledgers.length} sales unit${state.ledgers.length === 1 ? '' : 's'} connected`, tone: 'success' })
        : reaiBadge({ text: 'No Vipps access yet', tone: 'warn' });

  return reaiCard({
    id: 'vipps-workspace',
    eyebrow: 'ACCOUNTING PARTNER · REPORT API V2',
    title: `Fetch ${CFG.brand} payouts`,
    badge,
    body: html`
      ${state.error ? reaiCallout({ tone: 'danger', title: 'Could not check Vipps access', body: state.error }) : ''}
      ${state.notice ? reaiCallout({ tone: 'info', body: state.notice }) : ''}
      ${state.connected && !state.error && !state.notice && state.ledgers.length === 0
        ? reaiCallout({
            tone: 'info',
            title: `No Vipps sales unit connected for ${state.companyName} (${state.orgId})`,
            body: html`Sign in at <strong>portal.vippsmobilepay.com</strong>, open <strong>Reports → Accounting partners → Edit partner access</strong>, and grant <strong>ReAI</strong> access to your sales unit(s). Both ePayment/Recurring and Vippsnummer sales units are supported, and existing accounting partners stay active. Then click <strong>Refresh sales units &amp; banks</strong>.${state.truncated ? ' If you already granted access, enter the Vipps number or MSN below to look it up directly.' : ''}`,
          })
        : ''}
      ${!state.connected
        ? html`<p class="muted-note">No Vipps API keys needed. Grant <strong>ReAI</strong> accounting partner access in <strong>portal.vippsmobilepay.com</strong> (Reports → Accounting partners → Edit partner access), connect your company in ReAI above, and click <strong>Refresh sales units &amp; banks</strong>.</p>`
        : html`<p class="muted-note">Authorized via ReAI's Vipps MobilePay accounting partner keys. Only ledgers belonging to <strong>${state.companyName}</strong> (${state.orgId}) are accessible.</p>`}

      <form class="stack" hx-post="${basePath}/review" hx-target="#reconcile-output" hx-swap="innerHTML">
        <input type="hidden" name="workspaceTenantId" value="${state.tenantId}">
        <div class="mapping-grid">
          ${state.ledgers.length > 0
            ? html`<div class="field">
                <label for="vipps-ledger">Authorized Vipps sales unit</label>
                <select id="vipps-ledger" name="ledger">
                  ${state.ledgers.map((l, idx) => html`<option value="${encodeLedgerChoice(l)}"${idx === 0 ? html` selected` : ''}>${ledgerOptionLabel(l)}</option>`)}
                </select>
              </div>`
            : ''}
          <div class="field">
            <label for="reconcile-month">Payout month</label>
            <input id="reconcile-month" name="month" type="text" pattern="[0-9]{4}-[0-9]{2}" value="${defaultMonth}" required placeholder="YYYY-MM">
          </div>
          <div class="field">
            <label for="reconcile-bank">ReAI bank account</label>
            <select id="reconcile-bank" name="bankId">
              <option value="0">${state.banks.length > 0 ? 'Select bank account…' : 'Connect to ReAI to load banks'}</option>
              ${state.banks.map((b) => html`<option value="${b.id}"${b.id === state.selectedBankId ? html` selected` : ''}>${b.displayName} (${b.ledgerAccountNumber} · ${b.currencyCode})</option>`)}
            </select>
          </div>
          <div class="field">
            <label for="vipps-sales-unit">Sales unit override (optional)</label>
            <input id="vipps-sales-unit" name="salesUnit" type="text" autocomplete="off" placeholder="Vippsnr or MSN (e.g. 654321)">
          </div>
        </div>
        <div class="inline-row">
          <button type="submit" class="button primary">Review ${CFG.brand} payouts</button>
          <button type="button" class="button secondary" hx-post="${basePath}/refresh" hx-target="#vipps-workspace" hx-swap="outerHTML">Refresh sales units &amp; banks</button>
          <button type="button" class="button secondary" hx-post="${basePath}/sample" hx-target="#reconcile-output" hx-swap="innerHTML">Load sample review</button>
        </div>
      </form>
    `,
  });
}

/**
 * Renders a one-click sales unit picker when a company has several authorized Vipps ledgers
 * and none was preselected in the form.
 * @param {VippsLedger[]} ledgers
 * @param {string} month
 * @param {number} bankId
 */
function renderLedgerPicker(ledgers, month, bankId) {
  return reaiCard({
    eyebrow: 'MULTIPLE SALES UNITS',
    title: 'Choose which Vipps sales unit to review',
    badge: reaiBadge({ text: `${ledgers.length} ledgers`, tone: 'accent' }),
    body: html`
      <p class="muted-note">Each review fetches one month of daily reports for a single ledger. Pick one sales unit below:</p>
      <div class="stack-sm">
        ${ledgers.map((l) => html`
          <form class="inline-row" hx-post="/app/vipps/review" hx-target="#reconcile-output" hx-swap="innerHTML">
            <input type="hidden" name="ledger" value="${encodeLedgerChoice(l)}">
            <input type="hidden" name="month" value="${month}">
            <input type="hidden" name="bankId" value="${bankId}">
            <button type="submit" class="button secondary">Review ${ledgerOptionLabel(l)}</button>
          </form>
        `)}
      </div>
    `,
  });
}

/**
 * @param {{ rows: import('../../lib/reconcile.js').ReconcileRow[], month: string, currency: string, excluded: number, bankCount: number, isSample?: boolean, ledgerTitle?: string, settlements: import('../../lib/settlement-voucher.js').Settlement[], bankId: number }} state
 */
function renderReviewResults(state) {
  const { rows, month, currency, excluded, bankCount, isSample } = state;
  const matched = rows.filter((r) => r.match !== null).length;
  const totalNet = rows.reduce((s, r) => s + r.payout.amountMinor, 0);
  const csvRows = [
    ['provider', 'reference', 'payout_date', 'amount', 'currency', 'match_status', 'reai_bank_transaction_id', 'detail'],
    ...rows.map((r) => [CFG.brand, r.payout.reference, r.payout.date, (r.payout.amountMinor / 100).toFixed(2), r.payout.currency, r.status, r.match ? String(r.match.id) : '', r.payout.detail]),
  ];

  return html`
    ${reaiCard({
      eyebrow: 'RECONCILIATION PREVIEW',
      title: `${state.ledgerTitle || CFG.brand} · ${month}`,
      badge: isSample
        ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' })
        : reaiBadge({ text: `${matched}/${rows.length} matched`, tone: matched === rows.length && rows.length > 0 ? 'success' : 'warn' }),
      body: html`
        <div class="metric-grid">
          ${reaiMetric({ label: 'Payouts', value: String(rows.length), detail: `${excluded} other-currency excluded` })}
          ${reaiMetric({ label: 'Net payout total', value: `${formatMinor(totalNet)} ${currency}`, detail: `${bankCount} pending ReAI bank rows` })}
          ${reaiMetric({ label: 'Bank matches', value: `${matched} / ${rows.length}`, detail: '±8 day window, exact ref or unique amount' })}
        </div>

        ${rows.length === 0
          ? reaiCallout({ tone: 'info', body: `No ${currency} payouts found for ${month}.` })
          : html`
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Date</th><th>Reference</th><th class="num">Net amount</th><th>Bank match</th><th>ReAI Bank Tx</th><th>Details</th></tr></thead>
              <tbody>${rows.map(
                (r) => html`<tr>
                  <td class="mono">${r.payout.date}</td><td class="mono">${r.payout.reference}</td>
                  <td class="num">${formatMinor(r.payout.amountMinor)} ${r.payout.currency}</td>
                  <td>${reaiBadge({ text: r.status, tone: r.match ? 'success' : 'warn' })}</td>
                  <td class="mono">${r.match ? `#${r.match.id} (${r.match.transactionDate})` : '—'}</td>
                  <td>${r.payout.detail}</td>
                </tr>`,
              )}</tbody>
            </table></div>
            <form class="stack-sm" method="post" action="/app/vipps/export">
              <input type="hidden" name="filename" value="vipps-reconciliation-${month}.csv">
              <input type="hidden" name="rowsJson" value="${JSON.stringify(csvRows)}">
              <div><button type="submit" class="button secondary">Download reconciliation CSV ↓</button></div>
            </form>
          `}
      `,
    })}
    ${renderSettlementCard({ basePath: '/app/vipps', brand: CFG.brand, settlements: state.settlements, bankId: state.bankId, currency: state.currency, foreignProvider: false, ...(state.isSample ? { isSample: true } : {}) })}
  `;
}

/**
 * Handles /app/vipps/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  const basePath = '/app/vipps';

  if (pathname === basePath && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${basePath}/`, request.url), 301);
  if (pathname === `${basePath}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const state = await loadWorkspaceState(env, session);
    const defaultMonth = currentMonthIso();
    const body = html`
      <section class="app-intro"><p class="eyebrow">PAYMENTS & PAYOUTS</p><h1>${CFG.title}</h1><p class="lead">${CFG.lead}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-vipps-web', clientName: `ReAI ${CFG.brand} Reconcile (Web)` })}
        ${renderWorkspaceCard(state, defaultMonth)}
        <div id="reconcile-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: CFG.title, description: CFG.lead, activePath: `${basePath}/`, body }));
  }

  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  if (pathname === `${basePath}/refresh`) {
    const session = await readSession(env, request);
    const state = await loadWorkspaceState(env, session);
    if (!state.connected) {
      state.notice = 'Connect to ReAI and choose a company above first, then click Refresh sales units & banks.';
    }
    return htmlResponse(renderWorkspaceCard(state, currentMonthIso()));
  }

  if (pathname === `${basePath}/sample`) {
    const s = sampleData();
    return htmlResponse(renderReviewResults({ rows: matchPayouts(s.payouts, s.bankTx), month: s.month, currency: s.currency, excluded: 0, bankCount: s.bankTx.length, isSample: true, ledgerTitle: 'Sample Shop (NO:654321)', settlements: s.settlements, bankId: 0 }));
  }

  if (pathname === `${basePath}/settlement-voucher`) {
    return handleSettlementVoucher(request, env, { brand: CFG.brand, foreignProvider: false });
  }

  if (pathname === `${basePath}/export`) {
    const form = await request.formData();
    const filename = String(form.get('filename') ?? 'vipps-reconciliation.csv');
    const rows = /** @type {string[][]} */ (JSON.parse(String(form.get('rowsJson') ?? '[]')));
    return csvAttachment(filename, rows);
  }

  if (pathname === `${basePath}/review`) {
    try {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const company = session.tenants.find((t) => t.id === session.tenantId);
      if (!company) throw new HttpError(400, 'Select a valid ReAI company.');
      const creds = partnerCredentials(env);
      if (!creds) throw new HttpError(500, 'Vipps accounting partner credentials are not configured on this Worker.');

      const form = await request.formData();
      const workspaceTenantId = Number(form.get('workspaceTenantId') ?? '0');
      if (workspaceTenantId > 0 && workspaceTenantId !== company.id) {
        throw new HttpError(400, 'You switched companies in ReAI. Click Refresh sales units & banks above to load the selected company before reviewing.');
      }
      const bounds = monthBounds(String(form.get('month') ?? '').trim());
      const bankId = Number(form.get('bankId') ?? '0');
      const salesUnit = String(form.get('salesUnit') ?? '').trim();
      const chosen = decodeLedgerChoice(String(form.get('ledger') ?? ''));

      const settings = /** @type {import('../../lib/types.d.ts').CompanySettings} */ (
        await reaiRequest(env, '/api/company-settings', { token: session.accessToken, tenantId: company.id })
      );
      const scope = companyOrgScope(settings);

      const selection = salesUnit
        ? { salesUnit }
        : { ...(chosen.ledgerId ? { ledgerId: chosen.ledgerId } : {}), ...(chosen.handle ? { handle: chosen.handle } : {}) };

      const [vipps, bankTx] = await Promise.all([
        fetchVippsPayouts(creds, scope, selection, bounds.start, bounds.end),
        bankId > 0 ? loadPendingBankTransactions(env, session, bankId, bounds.month) : Promise.resolve([]),
      ]);

      if (vipps.needsSelection) {
        return htmlResponse(renderLedgerPicker(vipps.ledgers, bounds.month, bankId));
      }

      const matching = vipps.payouts.filter((p) => p.currency === company.currencyCode).sort((a, b) => b.date.localeCompare(a.date));
      const rows = matchPayouts(matching, bankTx);
      const note = vipps.openDates > 0
        ? reaiCallout({ tone: 'info', body: `${vipps.openDates === 1 ? 'One ledger date is' : 'Some ledger dates are'} still open in Vipps MobilePay, so a payout for that date may not be listed yet.` })
        : '';
      return htmlResponse(html`${note}${renderReviewResults({
        rows,
        month: bounds.month,
        currency: company.currencyCode,
        excluded: vipps.payouts.length - matching.length,
        bankCount: bankTx.length,
        ...(vipps.ledger ? { ledgerTitle: ledgerDisplayName(vipps.ledger) } : {}),
        settlements: vipps.settlements,
        bankId,
      })}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Review failed.';
      return htmlResponse(reaiCallout({ tone: 'danger', title: `Could not review ${CFG.brand}`, body: msg }));
    }
  }

  return errorResponse('Unknown reconciliation route.', 404);
}
