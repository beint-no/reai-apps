// @ts-check
import { assertPublicHttpsUrl, fetchJson } from '../../lib/api-http.js';
import { HttpError } from '../../lib/http.js';

/**
 * @typedef {'basic' | 'oauth' | 'bearer'} OngoingAuthType
 * @typedef {{
 *   warehouse?: string,
 *   apiBaseUrl?: string,
 *   goodsOwnerId: string | number,
 *   authType: OngoingAuthType | string,
 *   username?: string,
 *   password: string,
 * }} OngoingCredentials
 */

/**
 * Resolves the Ongoing REST v1 base URL (no trailing slash).
 * Supports both standard Ongoing hosts (`https://api.ongoingsystems.se/{warehouse}/api/v1`)
 * and Ongoing-compatible 3PL APIs such as QuickShip (`https://api.quickship.no/api/v1`).
 * @param {OngoingCredentials} creds
 * @returns {{ baseUrl: string, warehouse: string }}
 */
export function resolveBaseUrl(creds) {
  const custom = (creds.apiBaseUrl ?? '').trim().replace(/\/+$/, '');
  const warehouse = (creds.warehouse ?? '').trim();
  if (custom) {
    const parsed = assertPublicHttpsUrl(custom);
    return { baseUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`, warehouse };
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(warehouse)) {
    throw new HttpError(400, 'Enter the warehouse name from your Ongoing WMS login address (or a full https:// API base URL).');
  }
  return { baseUrl: `https://api.ongoingsystems.se/${encodeURIComponent(warehouse)}/api/v1`, warehouse };
}

/**
 * Encodes UTF-8 strings safely for HTTP Basic authorization.
 * @param {string} value
 */
function base64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * Builds authenticated headers and resolved base URL for Ongoing WMS / QuickShip REST v1.
 * @param {OngoingCredentials} creds
 * @param {string} scope
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 */
export async function connect(creds, scope, fetchImpl = fetch) {
  const { baseUrl, warehouse } = resolveBaseUrl(creds);
  const goodsOwnerId = String(creds.goodsOwnerId ?? '').trim();
  const authType = String(creds.authType ?? 'basic').trim().toLowerCase();
  const username = (creds.username ?? '').trim();
  const password = creds.password ?? '';
  if (!/^[1-9][0-9]*$/.test(goodsOwnerId) || Number(goodsOwnerId) > 2147483647) {
    throw new HttpError(400, 'Enter a valid numeric Goods Owner ID.');
  }
  if (!password) {
    throw new HttpError(400, 'Enter the API password, client secret, or bearer token.');
  }

  let authorization;
  if (authType === 'oauth') {
    if (!username) throw new HttpError(400, 'Enter the OAuth client ID.');
    const token = await fetchJson('https://login.ongoingwms.com/connect/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: username, client_secret: password, scope }).toString(),
    }, 'Ongoing WMS', fetchImpl);
    if (typeof token?.access_token !== 'string') {
      throw new HttpError(400, 'Ongoing WMS did not return an access token. Check the client ID and secret.');
    }
    authorization = `Bearer ${token.access_token}`;
  } else if (authType === 'bearer') {
    authorization = `Bearer ${password.trim()}`;
  } else {
    if (!username) throw new HttpError(400, 'Enter the API username (note: Ongoing API users typically start with "API ").');
    authorization = `Basic ${base64Utf8(`${username}:${password}`)}`;
  }

  return {
    baseUrl,
    warehouse,
    goodsOwnerId: Number(goodsOwnerId),
    headers: {
      authorization,
      accept: 'application/json',
      'accept-language': 'en',
      'user-agent': 'ReAI-OngoingWMS/1.0',
    },
  };
}

/**
 * Parses a strictly positive safe integer ID (rejects Ongoing's `-1` error sentinels and `0`).
 * @param {unknown} value
 * @returns {number | null}
 */
export function parsePositiveInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Flattens ASP.NET / Ongoing `modelState` validation errors into a compact readable string.
 * @param {any} parsed
 * @returns {string}
 */
function extractOngoingErrorDetail(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  const parts = [];
  if (typeof parsed.message === 'string' && parsed.message.trim()) parts.push(parsed.message.trim());
  else if (typeof parsed.error === 'string' && parsed.error.trim()) parts.push(parsed.error.trim());
  else if (typeof parsed.title === 'string' && parsed.title.trim()) parts.push(parsed.title.trim());

  if (parsed.modelState && typeof parsed.modelState === 'object') {
    const fieldErrors = [];
    for (const [key, val] of Object.entries(parsed.modelState)) {
      if (Array.isArray(val)) {
        for (const msg of val) {
          const s = String(msg ?? '').trim();
          if (s) fieldErrors.push(key ? `${key}: ${s}` : s);
        }
      } else if (typeof val === 'string' && val.trim()) {
        fieldErrors.push(key ? `${key}: ${val.trim()}` : val.trim());
      }
    }
    if (fieldErrors.length > 0) parts.push(fieldErrors.slice(0, 4).join('; '));
  }
  return parts.join(' — ');
}

/**
 * Request with Ongoing's documented 429 handling (`Retry-After` in seconds, no blind retry loop inside one call).
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @param {unknown | { method?: 'GET' | 'PUT' | 'PATCH' | 'POST' | 'DELETE', body?: unknown }} [bodyOrOpts]
 * @returns {Promise<any>}
 */
export async function ongoingRequest(url, headers, fetchImpl = fetch, bodyOrOpts = undefined) {
  let method = 'GET';
  /** @type {unknown} */
  let payload = undefined;
  if (bodyOrOpts !== undefined) {
    if (
      typeof bodyOrOpts === 'object' &&
      bodyOrOpts !== null &&
      !Array.isArray(bodyOrOpts) &&
      ('method' in bodyOrOpts || 'body' in bodyOrOpts) &&
      Object.keys(bodyOrOpts).every((k) => k === 'method' || k === 'body')
    ) {
      const opts = /** @type {{ method?: string, body?: unknown }} */ (bodyOrOpts);
      method = opts.method ?? (opts.body !== undefined ? 'PUT' : 'GET');
      payload = opts.body;
    } else {
      method = 'PUT';
      payload = bodyOrOpts;
    }
  }

  const reqHeaders = payload === undefined ? headers : { ...headers, 'content-type': 'application/json' };
  const res = await fetchImpl(url, {
    method,
    headers: reqHeaders,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    redirect: 'manual',
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after') ?? '');
    throw new HttpError(429, `Ongoing WMS is rate limiting this API user. Try again in ${Number.isFinite(wait) && wait > 0 ? `${Math.ceil(wait)} seconds` : 'a few minutes'}.`);
  }
  const text = await res.text();
  /** @type {any} */
  let parsed = null;
  if (text.trim()) {
    try { parsed = JSON.parse(text); } catch { parsed = null; }
  }
  if (res.status === 401 || res.status === 403) {
    const detail = extractOngoingErrorDetail(parsed);
    throw new HttpError(400, detail
      ? `Ongoing WMS rejected the request (HTTP ${res.status}): ${detail}`
      : 'Ongoing WMS rejected the API credentials. Check the username/token, password, goods owner ID, and API permissions.');
  }
  if (res.status === 404) {
    const detail = extractOngoingErrorDetail(parsed);
    throw new HttpError(404, detail
      ? `Ongoing WMS returned 404: ${detail}`
      : 'Ongoing WMS returned 404. Check the warehouse name or API base URL.');
  }
  if (!res.ok) {
    const detail = extractOngoingErrorDetail(parsed);
    throw new HttpError(400, detail ? `Ongoing WMS error (HTTP ${res.status}): ${detail}` : `Ongoing WMS API returned HTTP ${res.status}.`);
  }
  return parsed;
}
