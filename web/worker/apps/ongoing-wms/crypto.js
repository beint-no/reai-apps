// @ts-check
import { HttpError } from '../../lib/http.js';

/** @param {Uint8Array} bytes */
function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {string} value @returns {Uint8Array<ArrayBuffer>} */
function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Derives an AES-256-GCM key for encrypting credentials persisted in Durable Object SQLite.
 * Domain-separated from session cookies. Fails closed outside local dev when SESSION_SECRET is unset.
 * @param {string | undefined} masterSecret
 * @param {string} scope
 * @returns {Promise<CryptoKey>}
 */
async function deriveKey(masterSecret, scope) {
  const secret = (masterSecret ?? '').trim();
  if (!secret) throw new HttpError(500, 'SESSION_SECRET Worker secret is required to store integration credentials.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ongoing-wms-do-v1:${scope}:${secret}`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * @param {string | undefined} masterSecret
 * @param {string} scope
 * @param {string} plaintext
 * @returns {Promise<string>}
 */
export async function sealSecret(masterSecret, scope, plaintext) {
  const key = await deriveKey(masterSecret, scope);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
  return `${toBase64Url(iv)}.${toBase64Url(ct)}`;
}

/**
 * @param {string | undefined} masterSecret
 * @param {string} scope
 * @param {string} sealed
 * @returns {Promise<string>}
 */
export async function unsealSecret(masterSecret, scope, sealed) {
  const dot = sealed.indexOf('.');
  if (dot <= 0) throw new HttpError(500, 'Stored integration credential is corrupted.');
  const key = await deriveKey(masterSecret, scope);
  const iv = fromBase64Url(sealed.slice(0, dot));
  const ct = fromBase64Url(sealed.slice(dot + 1));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(pt);
}

/**
 * Deterministic RFC-4122-shaped UUID derived from SHA-256 of canonical parts for idempotent ReAI API retries.
 * @param {unknown[]} parts
 * @returns {Promise<string>}
 */
export async function deterministicUuid(parts) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts))));
  const b = hash.slice(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x50;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * SHA-256 hex digest for change detection.
 * @param {unknown} value
 * @returns {Promise<string>}
 */
export async function sha256Hex(value) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))));
  return Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('');
}
