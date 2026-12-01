// @ts-check
import { connect, ongoingRequest } from './connection.js';
import { syncOrder, sampleOrderSync, orderResult } from './orders.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard } from '../../lib/ui.js';

/** @typedef {{ sku: string, name: string, price: number, cost: number, barcode: string, stock: number }} WmsArticle */

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

/**
 * Reads the goods owner's articles from the Ongoing WMS Goods Owner REST API.
 * Docs: https://developer.ongoingwarehouse.com/REST/v1/index.html (base https://api.ongoingsystems.se/{warehouse}/api/v1/,
 * HTTP Basic or an OAuth 2.0 bearer token from the goods owner API user, GET /articles with goodsOwnerId, articleSystemIdFrom and maxArticlesToGet;
 * response fields articleSystemId, articleNumber, articleName, isActive, customerPrice, purchasePrice,
 * barCodeInfo.barCode, inventoryInfo.numberOfItems) and https://docs.ongoingwarehouse.com/manuals/api-access (API user from the warehouse).
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<WmsArticle[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const { warehouse, goodsOwnerId, headers } = await connect(creds, 'goodsowner:articles:read', fetchImpl);
  /** @type {WmsArticle[]} */
  const out = [];
  let from = 0;
  // Documented pagination: take the highest articleSystemId on a page and continue from that plus one
  // until a page is empty or short (https://developer.ongoingwarehouse.com/paginating-responses, 1000 per page).
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`https://api.ongoingsystems.se/${encodeURIComponent(warehouse)}/api/v1/articles`);
    url.searchParams.set('goodsOwnerId', goodsOwnerId);
    url.searchParams.set('articleSystemIdFrom', String(from));
    url.searchParams.set('maxArticlesToGet', String(PAGE_SIZE));
    const data = await ongoingRequest(url.toString(), headers, fetchImpl);
    /** @type {any[]} */ const items = Array.isArray(data) ? data : [];
    for (const a of items) {
      const sku = String(a.articleNumber ?? '').trim();
      if (!sku || a.isActive === false) continue;
      out.push({
        sku,
        name: String(a.articleName ?? sku).trim() || sku,
        price: Number(a.customerPrice ?? 0) || 0,
        cost: Number(a.purchasePrice ?? 0) || 0,
        barcode: String(a.barCodeInfo?.barCode ?? '').trim(),
        stock: Number(a.inventoryInfo?.numberOfItems ?? 0) || 0,
      });
    }
    if (items.length < PAGE_SIZE) return out;
    const next = Math.max(...items.map((a) => Number(a.articleSystemId ?? 0))) + 1;
    if (!(next > from)) throw new HttpError(502, 'Ongoing WMS paging did not advance.');
    from = next;
  }
  throw new HttpError(400, `The goods owner has more than ${PAGE_SIZE * MAX_PAGES} articles, more than one scan reads.`);
}

/**
 * @param {Array<{ sku: string, name: string, price: number, cost?: number, barcode?: string, stock: number, exists: boolean }>} articles
 * @param {boolean} isSample
 */
function renderWms(articles, isSample) {
  return reaiCard({
    eyebrow: 'ONGOING WMS → REAI PRODUCTS',
    title: `${articles.length} warehouse articles scanned`,
    badge: isSample ? reaiBadge({ text: 'Synthetic sample', tone: 'accent' }) : reaiBadge({ text: `${articles.filter((a) => !a.exists).length} new SKUs`, tone: 'success' }),
    body: html`<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Article / SKU</th><th>Name</th><th class="num">3PL Stock</th><th class="num">Price (NOK)</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${articles.map(
        (a, idx) => html`<tr id="og-row-${idx}">
          <td class="mono">${a.sku}</td><td><strong>${a.name}</strong></td><td class="num">${a.stock}</td><td class="num">${formatMinor(Math.round(a.price * 100))}</td>
          <td>${a.exists ? reaiBadge({ text: 'In ReAI', tone: 'neutral' }) : reaiBadge({ text: 'New SKU', tone: 'success' })}</td>
          <td>${a.exists || isSample
            ? html`<span class="muted-note">${isSample && !a.exists ? 'Demo only' : 'Synced'}</span>`
            : html`<form hx-post="/app/ongoing-wms/sync-article" hx-target="#og-row-${idx}" hx-swap="outerHTML">
                <input type="hidden" name="sku" value="${a.sku}"><input type="hidden" name="name" value="${a.name}"><input type="hidden" name="price" value="${a.price.toFixed(2)}"><input type="hidden" name="cost" value="${(a.cost ?? 0).toFixed(2)}"><input type="hidden" name="barcode" value="${a.barcode ?? ''}">
                <button type="submit" class="button primary">Create in ReAI</button>
              </form>`}</td>
        </tr>`,
      )}</tbody>
    </table></div>`,
  });
}

/** @param {string} prefix */
function credentialsFields(prefix) {
  return html`<div class="mapping-grid">
                <div class="field"><label for="${prefix}-wh">Warehouse name</label><input id="${prefix}-wh" name="warehouse" type="text" required pattern="[A-Za-z0-9_-]+" placeholder="Warehouse name"></div>
                <div class="field"><label for="${prefix}-owner">Goods Owner ID</label><input id="${prefix}-owner" name="goodsOwnerId" type="number" min="1" required placeholder="42"></div>
                <div class="field"><label for="${prefix}-auth">API user type</label><select id="${prefix}-auth" name="authType"><option value="oauth">OAuth (client ID and secret)</option><option value="basic">Basic (user name and password)</option></select></div>
                <div class="field"><label for="${prefix}-user">Client ID or user name</label><input id="${prefix}-user" name="username" type="text" required placeholder="From the API user"></div>
                <div class="field"><label for="${prefix}-pass">Client secret or password</label><input id="${prefix}-pass" name="password" type="password" autocomplete="off" required placeholder="From the API user"></div>
              </div>`;
}

/**
 * Handles /app/ongoing-wms/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  const basePath = '/app/ongoing-wms';
  const title = 'Ongoing WMS Warehouse Sync';
  const lead = 'Send a test picking order to Ongoing WMS or import warehouse articles into ReAI.';

  if (pathname === basePath && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${basePath}/`, request.url), 301);
  if (pathname === `${basePath}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    const body = html`
      <section class="app-intro"><p class="eyebrow">3PL WAREHOUSE & LOGISTICS (WMS)</p><h1>${title}</h1><p class="lead">${lead}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-ongoing-wms-web', clientName: `ReAI ${title} (Web)` })}
        ${reaiCard({
          title: 'Try an order sync',
          body: html`<p>See how a two-bottle bundle becomes two warehouse pick lines.</p>
            <button type="button" class="button secondary" hx-post="/app/ongoing-wms/order-sample" hx-target="#og-order-output">Run simulated sync</button>
            <details><summary>Use an Ongoing demo warehouse</summary>
              <form class="stack" hx-post="/app/ongoing-wms/order-sync" hx-target="#og-order-output">
                <p>Connect ReAI and enter a shipping order from the picking queue. This sends the remaining SKUs and quantities to your demo warehouse with a fictional delivery address. Run it again to read the warehouse status.</p>
                <div class="field"><label for="og-order-id">ReAI order ID</label><input id="og-order-id" name="orderId" type="number" min="1" step="1" required></div>
                ${credentialsFields('og-order')}
                <button class="button primary" type="submit">Sync to demo warehouse</button>
              </form></details>
            <div id="og-order-output" aria-live="polite"></div>`,
        })}
        ${reaiCard({
          eyebrow: 'ONGOING WMS REST API',
          title: 'Scan Ongoing WMS warehouse articles',
          body: html`<p class="muted-note">Ask your warehouse for the goods owner ID and a goods owner API user. Credentials are used only for this request and are never stored.</p>
            <form class="stack" hx-post="/app/ongoing-wms/scan" hx-target="#vt-output" hx-swap="innerHTML">
              ${credentialsFields('og-articles')}
              <div class="inline-row">
                <button type="submit" class="button primary">Scan Ongoing WMS SKUs</button>
                <button type="button" class="button secondary" hx-post="/app/ongoing-wms/sample" hx-target="#vt-output" hx-swap="innerHTML">Load sample warehouse</button>
              </div>
            </form>`,
        })}
        <div id="vt-output" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title, description: lead, activePath: `${basePath}/`, body }));
  }

  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  if (pathname === `${basePath}/order-sample`) return htmlResponse(orderResult(await sampleOrderSync(), true));

  if (pathname === `${basePath}/sample`) {
    return htmlResponse(renderWms([
      { sku: 'OG-1001', name: 'Nordic Wool Beanie (Black)', price: 399, stock: 148, exists: true },
      { sku: 'OG-1002', name: 'Alpine Insulated Flask 1L', price: 549, stock: 64, exists: false },
      { sku: 'OG-1003', name: 'Waterproof Trail Pack 28L', price: 1490, stock: 22, exists: false },
    ], true));
  }

  try {
    const form = await request.formData();
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');

    /** @type {Record<string, string>} */ const creds = {};
    for (const k of ['warehouse', 'goodsOwnerId', 'authType', 'username', 'password']) creds[k] = String(form.get(k) ?? '');

    if (pathname === `${basePath}/order-sync`) {
      const orderId = Number(form.get('orderId'));
      if (!Number.isSafeInteger(orderId) || orderId <= 0 || orderId > 2147483647) throw new HttpError(400, 'Enter a valid ReAI order ID.');
      const api = await connect(creds, 'goodsowner:orders:read goodsowner:orders:write', fetch);
      const result = await syncOrder(session.tenantId, orderId, Number(api.goodsOwnerId),
        () => reaiRequest(env, `/api/app-commerce/orders/${orderId}`, { token: session.accessToken, tenantId: session.tenantId }),
        (query, body) => ongoingRequest(`https://wms1.ongoingsystems.se/${api.warehouse}/api/v1/orders${query}`, api.headers, fetch, body));
      return htmlResponse(orderResult(result, false));
    }
    if (pathname === `${basePath}/scan`) {
      const [wItems, pRaw] = await Promise.all([
        fetchApi(creds),
        reaiAll(env, '/api/products', { token: session.accessToken, tenantId: session.tenantId }),
      ]);
      const skus = new Set();
      for (const p of /** @type {Array<{ variants?: Array<{ sku?: string | null }> }>} */ (pRaw)) {
        for (const v of p.variants ?? []) if (v.sku) skus.add(v.sku.trim().toLowerCase());
      }
      const articles = wItems.map((a) => ({ ...a, exists: skus.has(a.sku.toLowerCase()) }));
      return htmlResponse(renderWms(articles, false));
    }

    if (pathname === `${basePath}/sync-article`) {
      const sku = String(form.get('sku') ?? '').trim();
      const name = String(form.get('name') ?? '').trim();
      const price = Number(form.get('price') ?? '0');
      const cost = Number(form.get('cost') ?? '0');
      const barcode = String(form.get('barcode') ?? '').trim();
      if (!sku || !name) throw new HttpError(400, 'The article needs an article number and a name.');
      const found = /** @type {{ items?: Array<{ id: number, variants?: Array<{ sku?: string | null }> }> }} */ (
        await reaiRequest(env, '/api/products', { token: session.accessToken, tenantId: session.tenantId, query: { query: sku, page: '1', pageSize: '200' } })
      );
      const dup = (found.items ?? []).find((p) => (p.variants ?? []).some((v) => (v.sku ?? '').trim().toLowerCase() === sku.toLowerCase()));
      if (dup) return htmlResponse(html`<tr><td class="mono">${sku}</td><td><strong>${name}</strong></td><td class="num">—</td><td class="num">${formatMinor(Math.round(price * 100))}</td><td>${reaiBadge({ text: `Already in ReAI #${dup.id}`, tone: 'neutral' })}</td><td><span class="muted-note">Synced</span></td></tr>`);
      const created = /** @type {{ id: number }} */ (
        await reaiRequest(env, '/api/products', {
          token: session.accessToken, tenantId: session.tenantId, method: 'POST',
          body: { title: name, stockItem: true, variants: [{ sku, sellingPrice: price >= 0 ? price : 0, ...(cost > 0 ? { costPrice: cost } : {}), ...(barcode ? { barcode } : {}) }] },
        })
      );
      return htmlResponse(html`<tr><td class="mono">${sku}</td><td><strong>${name}</strong></td><td class="num">—</td><td class="num">${formatMinor(Math.round(price * 100))}</td><td>${reaiBadge({ text: `Created #${created.id}`, tone: 'success' })}</td><td><span class="muted-note">Synced</span></td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: 'Ongoing WMS error', body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown Ongoing WMS route.', 404);
}
