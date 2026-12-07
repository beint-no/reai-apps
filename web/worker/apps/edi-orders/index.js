// @ts-check
import { MAX_LINES } from '../../../apps/shared/edi-orders/parse.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, requireSameOrigin } from '../../lib/http.js';
import { reaiRequest } from '../../lib/reai.js';
import { appShell, reaiCallout, reaiCard } from '../../lib/ui.js';
import {
  externalReference, findImportedOrder, getCustomer, orderLink, orderRequest, readOrder,
  resolveLines, searchCustomers, signReview, verifyReview,
} from './orders.js';

/** @typedef {import('../../lib/types.d.ts').Env} Env */
/** @typedef {import('../../lib/types.d.ts').SessionData} Session */
/** @typedef {import('./orders.js').SourceOrder} SourceOrder */
/** @typedef {import('./orders.js').ReaiOrder} ReaiOrder */
/** @typedef {import('../../lib/html.js').SafeHtml} SafeHtml */

const BASE = '/app/edi-orders';
const ASSETS = '/app/shared/edi-orders';
const SOURCE = 'https://github.com/beint-no/reai-apps/tree/main/web/worker/apps/edi-orders';
const CLIENT = { clientId: 'reai-app-edi-orders', clientName: 'ReAI EDI Order Import' };
const TITLE = 'EDI Order Import';

/** @param {Session | null} session @param {SafeHtml} content @param {number} status */
function page(session, content, status = 200) {
  return htmlResponse(appShell({
    title: TITLE,
    description: 'Review an EHF XML or EDIFACT purchase order and create a customer order in ReAI.',
    activePath: `${BASE}/`,
    body: html`
      <div class="stack" data-edi-orders>
        <section class="app-intro">
          <h1>${TITLE}</h1>
          <p class="lead">Upload a purchase order, check the customer and products, then create the order in ReAI.</p>
        </section>
        ${renderConnectPanel(session, CLIENT)}
        ${content}
        <p class="muted-note"><a href="${SOURCE}">Open-source code and usage guide</a></p>
      </div>
    `,
  }), status);
}

function upload() {
  return reaiCard({
    title: 'Choose an order file',
    body: html`
      <script type="module" src="${ASSETS}/upload.js"></script>
      <form method="post" action="${BASE}/customer" id="edi-upload" class="stack-sm">
        <div class="field">
          <label for="edi-file">Order file</label>
          <input type="file" id="edi-file" accept=".xml,.edi,.edifact,.ord,.txt,application/xml,text/xml" required>
          <input type="hidden" name="order" id="edi-order">
        </div>
        <p class="muted-note">EHF or Peppol Order XML, or EDIFACT ORDERS D.96A / D.01B. One order with up to ${MAX_LINES} lines.</p>
        <div id="edi-file-error" role="alert"></div>
        <div class="inline-row">
          <button type="submit" class="button primary" id="edi-preview-button" disabled>Read order</button>
          <a href="${ASSETS}/example-order.xml" target="_blank" rel="noopener">View example XML</a>
          <a href="${ASSETS}/example-order.txt" target="_blank" rel="noopener">View example EDIFACT</a>
        </div>
      </form>
    `,
  });
}

/** @param {SourceOrder} order */
function orderDetails(order) {
  return html`
    <p><strong>${order.format} order ${order.reference}</strong> · ${order.lines.length} ${order.lines.length === 1 ? 'line' : 'lines'}</p>
    <p class="muted-note">${[order.buyerName, order.organizationNumber && `Org. no. ${order.organizationNumber}`, order.buyerGln && `Buyer GLN ${order.buyerGln}`].filter(Boolean).join(' · ')
      || 'The file has no supported buyer identifier. Identify the buyer from the original order.'}</p>
  `;
}

/** @param {SourceOrder} order @param {string} query @param {Awaited<ReturnType<typeof searchCustomers>> | null} results */
function chooseCustomer(order, query, results) {
  const orderValue = JSON.stringify(order);
  return reaiCard({
    title: 'Choose the ReAI customer',
    body: html`
      ${orderDetails(order)}
      <form method="post" action="${BASE}/customer" class="stack-sm">
        <input type="hidden" name="order" value="${orderValue}">
        <div class="field">
          <label for="edi-customer-search">Customer name or Norwegian organization number</label>
          <input id="edi-customer-search" type="text" enterkeyhint="search" name="customerSearch" value="${query}" maxlength="200" required>
        </div>
        <div class="inline-row"><button type="submit" class="button secondary">Find customer</button></div>
      </form>
      ${order.buyerGln ? html`<p class="muted-note">Use the buyer GLN to identify the customer, then select their ReAI record below.</p>` : ''}
      ${results?.hasNext ? html`<p class="muted-note">Showing the first 20 results. Search by a more specific name or organization number.</p>` : ''}
      ${results && !results.items.length ? html`<p role="status">No active customers found. Try another search or add the customer in ReAI.</p>` : ''}
      ${results?.items.length ? html`
        <form method="post" action="${BASE}/review" class="stack-sm">
          <input type="hidden" name="order" value="${orderValue}">
          <div class="field">
            <label for="edi-customer">Matching customers</label>
            <select id="edi-customer" name="customerId" required>
              <option value="">Select a customer</option>
              ${results.items.map((customer) => html`<option value="${customer.id}">${[customer.name, customer.organizationNumber, customer.number && `Customer ${customer.number}`].filter(Boolean).join(' · ')}</option>`)}
            </select>
          </div>
          <div class="inline-row"><button type="submit" class="button primary">Review order</button></div>
        </form>
      ` : ''}
    `,
  });
}

/**
 * @param {SourceOrder} order @param {Awaited<ReturnType<typeof resolveLines>>} rows
 * @param {string} customer @param {string} company @param {string} currency
 * @param {Awaited<ReturnType<typeof signReview>> | null} reviewed
 */
function review(order, rows, customer, company, currency, reviewed) {
  const number = new Intl.NumberFormat('en', { maximumFractionDigits: 8 });
  const amount = new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 8 });
  return reaiCard({
    title: 'Review order',
    body: html`
      ${orderDetails(order)}
      <p><strong>ReAI customer</strong> ${customer} · <strong>Company</strong> ${company}</p>
      <p class="muted-note">Orders use ReAI catalog prices in ${currency}. Check the original prices, discounts and delivery details in ReAI before fulfilling or invoicing.</p>
      <div class="table-wrap" role="region" aria-label="Order lines" tabindex="0">
        <table class="data-table">
          <thead><tr><th scope="col">ReAI product</th><th scope="col" class="num">Quantity</th><th scope="col" class="num">Unit price</th></tr></thead>
          <tbody>
            ${rows.map((row) => html`<tr>
              <td>
                ${row.line ? row.line.itemName : row.error}
                <div class="muted-note">GTIN <span class="mono">${row.source.gtin}</span></div>
              </td>
              <td class="num">${number.format(Number(row.source.quantity))}</td>
              <td class="num">${row.line ? amount.format(row.line.unitPrice) : '—'}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
      ${reviewed ? html`
        <form method="post" action="${BASE}/create" class="stack-sm">
          <input type="hidden" name="review" value="${reviewed.review}">
          <input type="hidden" name="signature" value="${reviewed.signature}">
          <div class="inline-row"><button type="submit" class="button primary">Create order in ReAI</button></div>
        </form>
        <p class="muted-note">Creates one order. Confirmation, packing and invoicing are handled separately in ReAI.</p>
      ` : html`<p role="status">Resolve the product issues in ReAI and upload the file again.</p>`}
    `,
  });
}

/** @param {Env} env @param {ReaiOrder} order @param {boolean} existing */
function complete(env, order, existing) {
  return reaiCallout({
    tone: 'success',
    title: existing ? 'This order was already imported' : 'Order created',
    body: html`<a href="${orderLink(env, order)}">Open order ${order.number} in ReAI</a>`,
  });
}

/** @param {URLSearchParams} form @param {string} name */
function field(form, name) {
  return form.get(name) ?? '';
}

/** @param {Request} request */
async function readForm(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415, 'Use the EDI Order Import form.');
  }
  const stream = request.body?.getReader();
  if (!stream) throw new HttpError(400, 'The form is empty.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  while (true) {
    const part = await stream.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 64 * 1024) {
      await stream.cancel();
      throw new HttpError(413, 'The review form is too large.');
    }
    text += decoder.decode(part.value, { stream: true });
  }
  return new URLSearchParams(text + decoder.decode());
}

/** @param {Request} request @param {Env} env */
export async function handle(request, env) {
  const path = new URL(request.url).pathname;
  const session = await readSession(env, request);
  if (request.method === 'GET' && (path === BASE || path === `${BASE}/`)) {
    return page(session, upload());
  }
  if (request.method !== 'POST' || ![`${BASE}/customer`, `${BASE}/review`, `${BASE}/create`].includes(path)) {
    throw new HttpError(404, 'Unknown EDI Order Import page.');
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const tenant = session?.tenants.find((candidate) => candidate.id === session.tenantId);
    if (!session || !tenant) throw new HttpError(401, 'Connect to ReAI and choose a company, then read the file again.');
    const credentials = { token: session.accessToken, tenantId: tenant.id };
    const form = await readForm(request);
    if (path === `${BASE}/create`) {
      const body = await verifyReview(credentials, field(form, 'review'), field(form, 'signature'));
      const existing = await findImportedOrder(env, credentials, body.externalReference);
      if (existing) return page(session, html`${complete(env, existing, true)}${upload()}`);
      try {
        const created = /** @type {ReaiOrder} */ (await reaiRequest(env, '/api/orders', { ...credentials, method: 'POST', body }));
        return page(session, html`${complete(env, created, false)}${upload()}`);
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 409) throw error;
        const duplicate = await findImportedOrder(env, credentials, body.externalReference);
        if (!duplicate) throw error;
        return page(session, html`${complete(env, duplicate, true)}${upload()}`);
      }
    }
    const order = readOrder(field(form, 'order'));
    if (path === `${BASE}/customer`) {
      const query = (form.has('customerSearch') ? field(form, 'customerSearch') : order.organizationNumber || order.buyerName).trim();
      if (query.length > 200) throw new HttpError(400, 'Shorten the customer search to 200 characters.');
      const matches = query ? await searchCustomers(env, credentials, query) : null;
      return page(session, html`${chooseCustomer(order, query, matches)}${upload()}`);
    }
    const customer = await getCustomer(env, credentials, Number(field(form, 'customerId')));
    const reference = await externalReference(customer.id, order.reference);
    const existing = await findImportedOrder(env, credentials, reference);
    if (existing) return page(session, html`${complete(env, existing, true)}${upload()}`);
    if (order.currency && order.currency !== tenant.currencyCode) {
      throw new HttpError(400, `This file uses ${order.currency}. ReAI catalog prices are in the selected company's currency (${tenant.currencyCode}).`);
    }
    const rows = await resolveLines(env, credentials, order);
    const lines = rows.flatMap(({ line }) => line ? [line] : []);
    const reviewed = lines.length === rows.length
      ? await signReview(credentials, await orderRequest(env, credentials, order, customer, tenant.currencyCode, reference, lines))
      : null;
    return page(session, html`${review(order, rows, customer.name ?? 'Selected customer', tenant.companyName, tenant.currencyCode, reviewed)}${upload()}`);
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Could not complete the request. Read the file again and check whether the order already exists.';
    return page(session, html`${reaiCallout({ tone: 'danger', title: 'Could not continue', body: message })}${upload()}`, error instanceof HttpError ? error.status : 502);
  }
}
