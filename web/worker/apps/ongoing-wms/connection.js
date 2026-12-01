// @ts-check
import { fetchJson } from '../../lib/api-http.js';
import { HttpError } from '../../lib/http.js';

/** @param {Record<string, string>} creds @param {string} scope @param {import('../../lib/api-http.js').FetchLike} fetchImpl */
export async function connect(creds, scope, fetchImpl) {
  const warehouse = (creds.warehouse ?? '').trim();
  const goodsOwnerId = (creds.goodsOwnerId ?? '').trim();
  const username = (creds.username ?? '').trim();
  const password = creds.password ?? '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(warehouse)) throw new HttpError(400, 'Enter the warehouse name from your Ongoing WMS login address.');
  if (!/^[1-9][0-9]*$/.test(goodsOwnerId) || Number(goodsOwnerId) > 2147483647 || !username || !password) throw new HttpError(400, 'Enter the goods owner ID and the API user credentials from your warehouse.');
  let authorization;
  if (creds.authType === 'oauth') {
    const token = await fetchJson('https://login.ongoingwms.com/connect/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: username, client_secret: password, scope }).toString(),
    }, 'Ongoing WMS', fetchImpl);
    if (typeof token?.access_token !== 'string') throw new HttpError(400, 'Ongoing WMS did not return an access token. Check the client ID and secret.');
    authorization = `Bearer ${token.access_token}`;
  } else {
    authorization = `Basic ${btoa(`${username}:${password}`)}`;
  }
  return { warehouse, goodsOwnerId, headers: { authorization, accept: 'application/json', 'accept-language': 'en' } };
}

/**
 * Request with Ongoing's documented 429 handling (Retry-After in seconds, no retry loop inside one request).
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @param {unknown} [body]
 */
export async function ongoingRequest(url, headers, fetchImpl, body = undefined) {
  const res = await fetchImpl(url, { headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { method: 'PUT', body: JSON.stringify(body) }), redirect: 'manual', signal: AbortSignal.timeout(25_000) });
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after') ?? '');
    throw new HttpError(429, `Ongoing WMS is rate limiting this API user. Try again in ${Number.isFinite(wait) && wait > 0 ? `${Math.ceil(wait)} seconds` : 'a few minutes'}.`);
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, 'Ongoing WMS rejected the API user. Check the credentials, the goods owner ID and the permissions for this operation.');
  if (res.status === 404) throw new HttpError(400, 'Ongoing WMS did not find this warehouse. Check the warehouse name in your login address.');
  if (!res.ok) throw new HttpError(400, `Ongoing WMS API returned HTTP ${res.status}.`);
  return res.json();
}
