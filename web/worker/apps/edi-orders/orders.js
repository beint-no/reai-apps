// @ts-check
import { GTIN, MAX_LINES } from '../../../apps/shared/edi-orders/parse.js';
import { HttpError } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';

/**
 * @typedef {import('../../../apps/shared/edi-orders/parse.js').SourceOrder} SourceOrder
 * @typedef {import('../../lib/types.d.ts').Env} Env
 * @typedef {{ token: string, tenantId: number }} Credentials
 * @typedef {{ id: number, name: string | null, number: string | null, organizationNumber: string | null,
 *   daysUntilDue: number | null, archived: boolean }} Customer
 * @typedef {{ variantId: number, barcode: string | null, sellingPrice: number,
 *   options: Record<string, string> }} Variant
 * @typedef {{ title: string, archived: boolean, stockItem: boolean, vatCode: string | null, variants: Variant[] }} Product
 * @typedef {{ variantId: number, itemName: string, quantity: number, unitPrice: number, vatCode: string | null }} OrderLine
 * @typedef {{ customerId: number, currencyCode: string, issueDate: string, daysUntilDue: number, internalComment: string,
 *   externalReference: string, buyerReference: string | null, orderLines: OrderLine[] }} OrderRequest
 * @typedef {{ number: string, webUrl: string, externalReference: string }} ReaiOrder
 */
const textEncoder = new TextEncoder();
const issueDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** @param {string} json @returns {SourceOrder} */
export function readOrder(json) {
  /** @type {SourceOrder} */
  let order;
  try {
    order = JSON.parse(json);
  } catch {
    throw new HttpError(400, 'Read the order file again.');
  }
  if (!order || !['EHF', 'EDIFACT'].includes(order.format) ||
      typeof order.reference !== 'string' || !order.reference.trim() || order.reference.length > 100 ||
      typeof order.buyerName !== 'string' || order.buyerName.length > 200 ||
      typeof order.buyerGln !== 'string' || !/^(?:\d{13})?$/.test(order.buyerGln) ||
      typeof order.organizationNumber !== 'string' || !/^(?:\d{9})?$/.test(order.organizationNumber) ||
      typeof order.buyerReference !== 'string' || order.buyerReference.length > 255 ||
      typeof order.currency !== 'string' || !/^(?:[A-Z]{3})?$/.test(order.currency) ||
      !Array.isArray(order.lines) || order.lines.length === 0 || order.lines.length > MAX_LINES) {
    throw new HttpError(400, `The order needs a valid reference and buyer details, and between 1 and ${MAX_LINES} lines.`);
  }
  const lineNumbers = new Set();
  for (const [index, line] of order.lines.entries()) {
    if (!line || typeof line.number !== 'string' || !line.number || line.number.length > 30 || lineNumbers.has(line.number)) {
      throw new HttpError(400, `Order line ${index + 1} needs a unique line number.`);
    }
    lineNumbers.add(line.number);
    if (typeof line.gtin !== 'string' || !GTIN.test(line.gtin)) {
      throw new HttpError(400, `Line ${line.number} needs a GTIN with 8, 12, 13 or 14 digits.`);
    }
    if (typeof line.quantity !== 'string' || !/^\d{1,8}(?:\.\d{1,2}0*)?$/.test(line.quantity) || Number(line.quantity) <= 0) {
      throw new HttpError(400, `Line ${line.number} needs a positive quantity with up to two decimal places.`);
    }
    if (!['', 'C62', 'H87', 'PCE', 'EA'].includes(line.unit)) {
      throw new HttpError(400, `Line ${line.number} uses unit ${line.unit}. This pilot imports piece quantities only.`);
    }
  }
  return order;
}

/** @param {Env} env @param {Credentials} credentials @param {string} search */
export async function searchCustomers(env, credentials, search) {
  const filter = /^\d{9}$/.test(search) ? { organizationNumber: search } : { name: search };
  const page = /** @type {{ items: Customer[], hasNext: boolean }} */ (await reaiRequest(env, '/api/customers', {
    ...credentials, query: { archived: 'false', pageSize: '20', ...filter },
  }));
  return page;
}

/** @param {Env} env @param {Credentials} credentials @param {number} customerId */
export async function getCustomer(env, credentials, customerId) {
  if (!Number.isSafeInteger(customerId) || customerId <= 0) throw new HttpError(400, 'Choose a customer in ReAI.');
  const customer = /** @type {Customer} */ (await reaiRequest(env, `/api/customers/${customerId}`, credentials));
  if (customer.archived) throw new HttpError(400, 'Choose an active customer in ReAI.');
  return customer;
}

/** @param {number} customerId @param {string} reference */
export async function externalReference(customerId, reference) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(JSON.stringify([customerId, reference])));
  return `edi-order:${new Uint8Array(digest).toHex()}`;
}

/** @param {Env} env @param {Credentials} credentials @param {string} reference */
export async function findImportedOrder(env, credentials, reference) {
  const page = /** @type {{ items: { id: number, externalReference: string }[] }} */ (await reaiRequest(env, '/api/orders', {
    ...credentials, query: { externalReference: reference, pageSize: '1' },
  }));
  const found = page.items.find((order) => order.externalReference === reference);
  return found ? /** @type {ReaiOrder} */ (await reaiRequest(env, `/api/orders/${found.id}`, credentials)) : null;
}

/** @param {Env} env @param {Credentials} credentials @param {string} gtin */
async function findVariants(env, credentials, gtin) {
  // Search by the significant digits and compare the full, zero-padded GTIN locally.
  const needle = gtin.replace(/^0+(?=\d)/, '');
  const products = /** @type {Product[]} */ (await reaiAll(env, '/api/products', {
    ...credentials, query: { query: needle, archived: 'false' }, maxPages: 2,
  }));
  return products.filter((product) => !product.archived).flatMap((product) => product.variants
    .filter(({ barcode }) => barcode && GTIN.test(barcode) && barcode.padStart(14, '0') === gtin)
    .map((variant) => ({ product, variant })));
}

/** @param {Env} env @param {Credentials} credentials @param {SourceOrder} order */
export async function resolveLines(env, credentials, order) {
  const gtins = [...new Set(order.lines.map(({ gtin }) => gtin.padStart(14, '0')))];
  /** @type {Map<string, Awaited<ReturnType<typeof findVariants>>>} */
  const matches = new Map();
  for (let offset = 0; offset < gtins.length; offset += 4) {
    await Promise.all(gtins.slice(offset, offset + 4).map(async (gtin) => {
      matches.set(gtin, await findVariants(env, credentials, gtin));
    }));
  }
  return order.lines.map((source) => {
    const variants = matches.get(source.gtin.padStart(14, '0')) ?? [];
    const match = variants[0];
    if (!match) return { source, error: 'No active ReAI product has this barcode.' };
    if (variants.length !== 1) return { source, error: 'More than one ReAI variant has this barcode.' };
    const { product, variant } = match;
    const quantity = Number(source.quantity);
    const unitPrice = variant.sellingPrice;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0 || unitPrice > 10_000_000) {
      return { source, error: 'Set a positive selling price on this ReAI variant.' };
    }
    if (product.stockItem && !Number.isInteger(quantity)) {
      return { source, error: 'ReAI stock items require whole quantities.' };
    }
    const options = Object.values(variant.options).filter(Boolean).join(' / ');
    const itemName = options ? `${product.title} (${options})` : product.title;
    return { source, line: { variantId: variant.variantId, itemName, quantity, unitPrice, vatCode: product.vatCode || null } };
  });
}

/** @param {Env} env @param {Credentials} credentials @param {SourceOrder} order @param {Customer} customer
 * @param {string} currencyCode @param {string} reference @param {OrderLine[]} orderLines @returns {Promise<OrderRequest>} */
export async function orderRequest(env, credentials, order, customer, currencyCode, reference, orderLines) {
  const defaults = customer.daysUntilDue == null
    ? /** @type {{ daysUntilDue: number }} */ (await reaiRequest(env, '/api/invoice-settings', credentials))
    : customer;
  return {
    customerId: customer.id, currencyCode, issueDate: issueDateFormat.format(), daysUntilDue: defaults.daysUntilDue ?? 0,
    internalComment: [`EDI purchase order ${order.reference}`, order.buyerGln && `Buyer GLN ${order.buyerGln}`].filter(Boolean).join('\n'),
    buyerReference: order.buyerReference || null, externalReference: reference, orderLines,
  };
}

/** @param {Credentials} credentials */
function reviewKey(credentials) {
  return crypto.subtle.importKey('raw', textEncoder.encode(credentials.token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** @param {Credentials} credentials @param {OrderRequest} body */
export async function signReview(credentials, body) {
  const review = JSON.stringify({ app: 'edi-orders', tenantId: credentials.tenantId, expires: Date.now() + 15 * 60_000, body });
  const signature = await crypto.subtle.sign('HMAC', await reviewKey(credentials), textEncoder.encode(review));
  return { review, signature: new Uint8Array(signature).toHex() };
}

/** @param {Credentials} credentials @param {string} review @param {string} signature @returns {Promise<OrderRequest>} */
export async function verifyReview(credentials, review, signature) {
  const valid = /^[0-9a-f]{64}$/.test(signature) && await crypto.subtle.verify(
    'HMAC', await reviewKey(credentials), Uint8Array.fromHex(signature), textEncoder.encode(review),
  );
  if (valid) {
    const parsed = JSON.parse(review);
    if (parsed.app === 'edi-orders' && parsed.tenantId === credentials.tenantId && parsed.expires >= Date.now()) return parsed.body;
  }
  throw new HttpError(400, 'This review expired or the connection changed. Upload the file again.');
}

/** @param {Env} env @param {ReaiOrder} order */
export function orderLink(env, order) {
  const link = new URL(order.webUrl);
  if (link.origin !== reaiOrigin(env)) throw new HttpError(502, 'ReAI returned an unexpected order link.');
  return link.href;
}
