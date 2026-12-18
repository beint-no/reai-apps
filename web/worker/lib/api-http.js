// @ts-check
import { html } from './html.js';
import { HttpError } from './http.js';
import { reaiCard } from './ui.js';

/**
 * @typedef {{ name: string, label: string, type?: 'text' | 'password' | 'url' | 'date', placeholder?: string, required?: boolean, defaultValue?: string }} ApiFieldSpec
 * @typedef {(input: string | URL, init?: RequestInit) => Promise<Response>} FetchLike
 */

/** Loopback, private, link-local, CGNAT and "this network" IPv4 ranges. */
const PRIVATE_IPV4_RE = /^(0|10|127)\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^192\.168\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
/**
 * IPv6 unspecified and loopback, unique local (fc00::/7), link-local (fe80::/10), and addresses that embed
 * IPv4: mapped (::ffff:0:0/96), compatible (::/96) and NAT64 (64:ff9b::/96). The URL parser serializes IPv6
 * in lowercase without leading zeros.
 */
const PRIVATE_IPV6_RE = /^\[(::1?|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*|::ffff:.*|::[0-9a-f]{1,4}(:[0-9a-f]{1,4})?|64:ff9b::.*)\]$/;

/**
 * True for hosts that name the local machine or a private network. The URL parser already normalizes
 * decimal, octal and hex IPv4 forms to dotted quads.
 * @param {string} hostname URL hostname (lowercase, IPv6 in brackets)
 */
function isPrivateHost(hostname) {
  const host = hostname.replace(/\.$/, '');
  if (/^[0-9]+(\.[0-9]+){3}$/.test(host)) return PRIVATE_IPV4_RE.test(host);
  if (host.startsWith('[')) return PRIVATE_IPV6_RE.test(host);
  return host === '' || host === 'localhost' || /\.(localhost|local|internal)$/.test(host);
}

/**
 * Validates that an upstream API URL uses a public https:// host (SSRF guard).
 * @param {string} rawUrl
 * @returns {URL}
 */
export function assertPublicHttpsUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HttpError(400, 'Enter a valid https:// API URL.');
  }
  if (parsed.protocol !== 'https:' || isPrivateHost(parsed.hostname)) {
    throw new HttpError(400, 'API URL must use a public https:// host.');
  }
  return parsed;
}

/** @param {unknown} v */
export function num(v) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '0').replace(',', '.').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** @param {unknown} v @param {string} [fallback] */
export function isoDate(v, fallback) {
  const s = String(v ?? '').trim();
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(s)) return s.slice(0, 10);
  return fallback ?? new Date().toISOString().slice(0, 10);
}

/**
 * Extracts an array from common REST JSON envelopes.
 * @param {any} payload
 * @param {string[]} [keys]
 * @returns {any[]}
 */
export function pickList(payload, keys = ['items', 'values', 'data', 'records', 'results', 'entries', 'orders', 'expenses', 'shifts', 'users', 'invoices', 'transactions', 'consignments']) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const k of keys) {
    if (Array.isArray(payload[k])) return payload[k];
  }
  return [];
}

/**
 * Seconds to wait from `Retry-After` (seconds or HTTP date) or `x-ratelimit-reset` (seconds or epoch seconds).
 * @param {Response} res
 * @returns {number}
 */
export function retryAfterSeconds(res) {
  const raw = res.headers.get('retry-after') ?? res.headers.get('x-ratelimit-reset') ?? '';
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    const seconds = n > 1_000_000_000 ? n - Date.now() / 1000 : n;
    return Math.max(1, Math.ceil(seconds));
  }
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : 0;
}

/**
 * Performs a bounded HTTPS JSON request with consistent error formatting.
 * @param {string} url
 * @param {RequestInit} init
 * @param {string} brand
 * @param {FetchLike} [fetchImpl]
 * @returns {Promise<any>}
 */
export async function fetchJson(url, init, brand, fetchImpl = fetch) {
  assertPublicHttpsUrl(url);
  const res = await fetchImpl(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new HttpError(400, `${brand} API redirected the request (HTTP ${res.status}). Check the API address and that the key belongs to this environment.`);
  }
  if (res.status === 429) {
    const wait = retryAfterSeconds(res);
    throw new HttpError(429, `${brand} API rate limit reached.${wait ? ` Try again in ${wait} seconds.` : ' Try again in a minute.'}`);
  }
  if (!res.ok) {
    const statusNote = res.status === 401 || res.status === 403 ? 'rejected the API key/token' : `returned HTTP ${res.status}`;
    throw new HttpError(400, `${brand} API ${statusNote}. Verify your credentials and permissions.`);
  }
  return res.json();
}

/**
 * Reusable SSR card for a provider's live REST API fetch form.
 * @param {{ basePath: string, targetId: string, brand: string, hint: string, fields: ApiFieldSpec[], extraFields?: import('./html.js').HtmlValue, sampleAction?: boolean }} opts
 */
export function renderApiFetchCard(opts) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  return reaiCard({
    eyebrow: `LIVE ${opts.brand.toUpperCase()} REST API`,
    title: `Fetch live directly from ${opts.brand} API`,
    body: html`
      <p class="muted-note">${opts.hint} Credentials are used only for this single HTTPS request and are never stored.</p>
      <form class="stack" hx-post="${opts.basePath}/fetch-api" hx-target="#${opts.targetId}" hx-swap="innerHTML">
        <div class="mapping-grid">
          ${opts.fields.map((f) => {
            const val = f.defaultValue === '$MONTH_START' ? monthStart : f.defaultValue === '$TODAY' ? today : (f.defaultValue ?? '');
            return html`<div class="field">
              <label for="api-${f.name}">${f.label}</label>
              <input id="api-${f.name}" name="${f.name}" type="${f.type ?? 'text'}" value="${val}"${f.type === 'password' ? html` autocomplete="off"` : ''}${f.required !== false ? html` required` : ''}${f.placeholder ? html` placeholder="${f.placeholder}"` : ''}>
            </div>`;
          })}
        </div>
        ${opts.extraFields ?? ''}
        <div class="inline-row">
          <button type="submit" class="button primary">Fetch from ${opts.brand} API</button>
          ${opts.sampleAction ? html`<button type="button" class="button secondary" hx-post="${opts.basePath}/sample" hx-target="#${opts.targetId}" hx-swap="innerHTML">Load sample preview</button>` : ''}
        </div>
      </form>
    `,
  });
}
