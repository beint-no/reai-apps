// @ts-check
import { PDF } from '@libpdf/core';

const worker = self;
const postMessage = /** @type {(message: unknown, transfer: Transferable[]) => void} */ (worker.postMessage.bind(worker));
const maxBytes = 25 * 1024 * 1024;
const ownerAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** @param {Uint8Array} bytes @param {string} marker */
function containsMarker(bytes, marker) {
  const needle = new TextEncoder().encode(marker);
  for (let offset = 0; offset <= bytes.length - needle.length; offset++) {
    let match = true;
    for (let index = 0; index < needle.length; index++) {
      if (bytes[offset + index] !== needle[index]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function randomOwnerPassword() {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  return Array.from(random, byte => ownerAlphabet[byte % ownerAlphabet.length]).join('');
}

/** @param {ArrayBuffer} buffer @param {string} password */
async function protect(buffer, password) {
  if (buffer.byteLength > maxBytes) throw new Error('Choose a PDF up to 25 MB.');
  const bytes = new Uint8Array(buffer);
  if (containsMarker(bytes, '/ByteRange')) throw new Error('Signed PDFs cannot be password-protected here.');
  const pdf = await PDF.load(bytes);
  if (pdf.isEncrypted) throw new Error('This PDF already has password protection.');
  pdf.setProtection({
    userPassword: password,
    ownerPassword: randomOwnerPassword(),
    algorithm: 'AES-256',
    encryptMetadata: true,
    permissions: {
      print: true,
      printHighQuality: true,
      accessibility: true,
      fillForms: true,
      annotate: false,
      copy: false,
      modify: false,
      assemble: false,
    },
  });
  const output = await pdf.save();
  const outputBuffer = /** @type {ArrayBuffer} */ (output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength));
  postMessage({ ok: true, bytes: outputBuffer }, [outputBuffer]);
}

/** @param {MessageEvent<{buffer?: ArrayBuffer, password?: string}>} event */
async function handleMessage(event) {
  const { buffer, password } = event.data ?? {};
  if (!(buffer instanceof ArrayBuffer) || typeof password !== 'string') return;
  try {
    await protect(buffer, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not protect this PDF.';
    postMessage({ ok: false, message }, []);
  }
}

worker.addEventListener('message', event => void handleMessage(event));
