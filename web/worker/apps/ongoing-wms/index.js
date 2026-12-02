// @ts-check
import { connect } from './connection.js';
import { sampleOrderSync, orderResult } from './orders.js';
import { fetchAllOngoingArticles, resolveNonNegativeStock } from './sync-engine.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard } from '../../lib/ui.js';

/** @typedef {{ sku: string, name: string, price: number, cost: number, barcode: string, stock: number }} WmsArticle */

/**
 * Reads the goods owner's active articles from Ongoing WMS / QuickShip REST v1.
 * @param {import('./connection.js').OngoingCredentials} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<WmsArticle[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const { baseUrl, goodsOwnerId, headers } = await connect(creds, 'goodsowner:articles:read', fetchImpl);
  const items = await fetchAllOngoingArticles(baseUrl, goodsOwnerId, headers, fetchImpl);
  /** @type {WmsArticle[]} */
  const out = [];
  for (const a of items) {
    const sku = String(a?.articleNumber ?? '').trim();
    if (!sku || a?.isActive === false) continue;
    out.push({
      sku,
      name: String(a?.articleName ?? sku).trim() || sku,
      price: Number(a?.customerPrice ?? 0) || 0,
      cost: Number(a?.purchasePrice ?? 0) || 0,
      barcode: String(a?.barCodeInfo?.barCode ?? '').trim(),
      stock: resolveNonNegativeStock(a?.inventoryInfo) ?? 0,
    });
  }
  return out;
}

/** @param {import('../../lib/types.d.ts').Env} env @param {number} tenantId */
function syncStub(env, tenantId) {
  return env.ONGOING_WMS_SYNC.get(env.ONGOING_WMS_SYNC.idFromName(`tenant-${tenantId}`));
}

/** @param {string} state */
function stateBadge(state) {
  if (state === 'FULFILLED_IN_REAI') return reaiBadge({ text: 'Fulfilled in ReAI', tone: 'success' });
  if (state === 'CAPTURE_PENDING') return reaiBadge({ text: 'Awaiting capture', tone: 'warn' });
  if (state === 'PARTIALLY_SHIPPED') return reaiBadge({ text: 'Partially shipped', tone: 'accent' });
  if (state === 'PICKING') return reaiBadge({ text: 'Picking in WMS', tone: 'accent' });
  if (state === 'SENT') return reaiBadge({ text: 'Sent to WMS', tone: 'neutral' });
  if (state === 'CANCELLED') return reaiBadge({ text: 'Cancelled', tone: 'neutral' });
  if (state === 'RETURNED') return reaiBadge({ text: 'Returned', tone: 'warn' });
  if (state === 'ERROR') return reaiBadge({ text: 'Error', tone: 'danger' });
  return reaiBadge({ text: state, tone: 'neutral' });
}

/**
 * Renders the continuous background sync control panel + order queue + recent logs.
 * @param {import('./sync-do.js').SyncStatusResponse} status
 * @param {Array<{ id: number, name: string }>} reaiWarehouses
 * @param {string} [notice]
 * @param {string} [error]
 */
function renderSyncDashboard(status, reaiWarehouses, notice, error) {
  const c = status.config;
  const badge = !status.configured
    ? reaiBadge({ text: 'Not configured', tone: 'neutral' })
    : c?.enabled
      ? reaiBadge({ text: `Running every ${c.intervalSeconds}s`, tone: 'success' })
      : reaiBadge({ text: 'Paused', tone: 'warn' });

  return html`<div id="og-sync-panel" class="stack">
    ${notice ? reaiCallout({ tone: 'success', title: 'Sync updated', body: notice }) : ''}
    ${error ? reaiCallout({ tone: 'danger', title: 'Ongoing WMS error', body: error }) : ''}

    ${reaiCard({
      eyebrow: 'CONTINUOUS BACKGROUND SYNC (DURABLE OBJECT)',
      title: status.configured ? `Connected to ${c?.apiBaseUrl || c?.warehouse} · Goods Owner #${c?.goodsOwnerId}` : 'Configure continuous ReAI ↔ Ongoing WMS sync',
      badge,
      body: html`
        ${status.configured && c ? html`
          <p class="muted-note">
            Synced SKUs: <strong>${status.articleCount}</strong> · Tracked orders: <strong>${status.orders.length}</strong>
            ${c.lastRunAt ? html` · Last run: <span class="mono">${c.lastRunAt}</span>` : ''}
            ${status.nextAlarmAt ? html` · Next scheduled run: <span class="mono">${status.nextAlarmAt}</span>` : ''}
          </p>
          ${c.lastError ? reaiCallout({ tone: 'warn', title: 'Last sync warning', body: c.lastError }) : ''}
          <div class="inline-row">
            <form hx-post="/app/ongoing-wms/sync/run" hx-target="#og-sync-panel" hx-swap="outerHTML">
              <button type="submit" class="button primary">Sync now</button>
            </form>
            <form hx-post="/app/ongoing-wms/sync/toggle" hx-target="#og-sync-panel" hx-swap="outerHTML">
              <input type="hidden" name="enabled" value="${c.enabled ? 'false' : 'true'}">
              <button type="submit" class="button secondary">${c.enabled ? 'Pause background sync' : 'Resume background sync'}</button>
            </form>
            <form hx-post="/app/ongoing-wms/sync/disconnect" hx-target="#og-sync-panel" hx-swap="outerHTML">
              <button type="submit" class="button secondary">Disconnect &amp; wipe secrets</button>
            </form>
          </div>
        ` : html`
          <p class="muted-note">Runs continuously server-side via a per-tenant SQLite Durable Object alarm. Credentials and your company-scoped ReAI token are AES-256-GCM encrypted at rest and never exposed to browsers.</p>
        `}

        <details${status.configured ? '' : html` open`}>
          <summary>${status.configured ? 'Edit connection & sync settings' : 'Connection & sync settings'}</summary>
          <form class="stack" hx-post="/app/ongoing-wms/sync/configure" hx-target="#og-sync-panel" hx-swap="outerHTML">
            <div class="mapping-grid">
              <div class="field">
                <label for="og-cfg-wh">Ongoing warehouse name</label>
                <input id="og-cfg-wh" name="warehouse" type="text" pattern="[A-Za-z0-9_-]*" value="${c?.warehouse ?? ''}" placeholder="Quickship">
              </div>
              <div class="field">
                <label for="og-cfg-url">Custom API base URL (optional, e.g. QuickShip prod)</label>
                <input id="og-cfg-url" name="apiBaseUrl" type="url" value="${c?.apiBaseUrl ?? ''}" placeholder="https://api.quickship.no/api/v1">
              </div>
              <div class="field">
                <label for="og-cfg-owner">Goods Owner ID</label>
                <input id="og-cfg-owner" name="goodsOwnerId" type="number" min="1" required value="${c ? String(c.goodsOwnerId) : ''}" placeholder="156">
              </div>
              <div class="field">
                <label for="og-cfg-auth">Auth mode</label>
                <select id="og-cfg-auth" name="authType">
                  <option value="basic"${(c?.authType ?? 'basic') === 'basic' ? html` selected` : ''}>Basic (Ongoing API user, e.g. API user@domain)</option>
                  <option value="oauth"${c?.authType === 'oauth' ? html` selected` : ''}>OAuth 2.0 (client ID + secret)</option>
                  <option value="bearer"${c?.authType === 'bearer' ? html` selected` : ''}>Bearer JWT (QuickShip API)</option>
                </select>
              </div>
              <div class="field">
                <label for="og-cfg-user">API username or OAuth client ID</label>
                <input id="og-cfg-user" name="username" type="text" value="${c?.username ?? ''}" placeholder="API post@aiak.no">
              </div>
              <div class="field">
                <label for="og-cfg-pass">API password / secret / bearer token${status.configured ? ' (leave blank to keep)' : ''}</label>
                <input id="og-cfg-pass" name="password" type="password" autocomplete="off"${status.configured ? '' : html` required`} placeholder="Stored AES-256-GCM encrypted">
              </div>
              <div class="field">
                <label for="og-cfg-ogwh">Ongoing Warehouse ID (optional)</label>
                <input id="og-cfg-ogwh" name="ongoingWarehouseId" type="number" min="1" value="${c?.ongoingWarehouseId ? String(c.ongoingWarehouseId) : ''}" placeholder="Auto-detected if sole warehouse">
              </div>
              <div class="field">
                <label for="og-cfg-prefix">Order number prefix</label>
                <input id="og-cfg-prefix" name="orderPrefix" type="text" value="${c?.orderPrefix ?? 'REAI-'}" placeholder="REAI-">
              </div>
              <div class="field">
                <label for="og-cfg-tr">Transporter code (optional)</label>
                <input id="og-cfg-tr" name="transporterCode" type="text" value="${c?.transporterCode ?? ''}" placeholder="BRING">
              </div>
              <div class="field">
                <label for="og-cfg-trs">Transporter service code (optional)</label>
                <input id="og-cfg-trs" name="transporterServiceCode" type="text" value="${c?.transporterServiceCode ?? ''}" placeholder="5800">
              </div>
              <div class="field">
                <label for="og-cfg-int">Poll interval (seconds)</label>
                <input id="og-cfg-int" name="intervalSeconds" type="number" min="60" max="3600" value="${String(c?.intervalSeconds ?? 120)}">
              </div>
              <div class="field">
                <label for="og-cfg-rwh">ReAI warehouse for stock sync</label>
                <select id="og-cfg-rwh" name="reaiWarehouseId">
                  <option value="">None (skip stock sync)</option>
                  ${reaiWarehouses.map((w) => html`<option value="${w.id}"${c?.reaiWarehouseId === w.id ? html` selected` : ''}>${w.name}</option>`)}
                </select>
              </div>
            </div>
            <div class="inline-row">
              <label><input type="checkbox" name="syncArticles" value="1"${c?.syncArticles !== false ? html` checked` : ''}> Push ReAI stock SKUs → Ongoing</label>
              <label><input type="checkbox" name="syncOrders" value="1"${c?.syncOrders !== false ? html` checked` : ''}> Push paid shipping orders → Ongoing (bundles expanded)</label>
              <label><input type="checkbox" name="syncFulfillments" value="1"${c?.syncFulfillments !== false ? html` checked` : ''}> Write back Ongoing shipments &amp; tracking → ReAI</label>
              <label><input type="checkbox" name="syncInventory" value="1"${c?.syncInventory === true ? html` checked` : ''}> Sync Ongoing stock levels → ReAI</label>
            </div>
            <div class="inline-row">
              <button type="submit" class="button primary">${status.configured ? 'Save & test connection' : 'Test, save & start continuous sync'}</button>
            </div>
          </form>
        </details>
      `,
    })}

    ${status.orders.length > 0 ? reaiCard({
      eyebrow: 'ORDER FULFILLMENT PIPELINE',
      title: `${status.orders.length} synced order(s)`,
      body: html`<div class="table-wrap"><table class="data-table">
        <thead><tr><th>ReAI Order</th><th>Ongoing Order</th><th>WMS Status</th><th>Tracking</th><th>ReAI State</th><th>Action</th></tr></thead>
        <tbody>${status.orders.map((o) => html`<tr>
          <td class="mono">#${o.reaiOrderId} (${o.reaiOrderNumber})</td>
          <td class="mono">${o.ongoingOrderNumber}${o.ongoingOrderId ? ` · #${o.ongoingOrderId}` : ''}</td>
          <td>${o.ongoingStatusText || (o.ongoingStatusNumber != null ? String(o.ongoingStatusNumber) : '—')}</td>
          <td class="mono">${o.trackingNumbers.length ? o.trackingNumbers.join(', ') : '—'}</td>
          <td>${stateBadge(o.state)}${o.lastError ? html`<div class="muted-note">${o.lastError}</div>` : ''}</td>
          <td>${o.state === 'FULFILLED_IN_REAI' || o.state === 'CANCELLED' || o.state === 'RETURNED'
            ? html`<span class="muted-note">Done</span>`
            : html`<form hx-post="/app/ongoing-wms/sync/retry" hx-target="#og-sync-panel" hx-swap="outerHTML">
                <input type="hidden" name="orderId" value="${o.reaiOrderId}">
                <button type="submit" class="button secondary">Sync</button>
              </form>`}</td>
        </tr>`)}</tbody>
      </table></div>`,
    }) : ''}

    ${status.logs.length > 0 ? reaiCard({
      eyebrow: 'RECENT SYNC ACTIVITY',
      title: 'Worker log',
      body: html`<div class="table-wrap"><table class="data-table">
        <thead><tr><th>Time (UTC)</th><th>Type</th><th>Message</th></tr></thead>
        <tbody>${status.logs.map((l) => html`<tr>
          <td class="mono">${l.createdAt.replace('T', ' ').slice(0, 19)}</td>
          <td>${reaiBadge({ text: l.kind, tone: l.level === 'error' ? 'danger' : l.level === 'warn' ? 'warn' : 'neutral' })}</td>
          <td>${l.message}</td>
        </tr>`)}</tbody>
      </table></div>`,
    }) : ''}
  </div>`;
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
    <div class="field"><label for="${prefix}-wh">Warehouse name</label><input id="${prefix}-wh" name="warehouse" type="text" pattern="[A-Za-z0-9_-]*" placeholder="Quickship"></div>
    <div class="field"><label for="${prefix}-url">Custom API base URL (optional)</label><input id="${prefix}-url" name="apiBaseUrl" type="url" placeholder="https://api.quickship.no/api/v1"></div>
    <div class="field"><label for="${prefix}-owner">Goods Owner ID</label><input id="${prefix}-owner" name="goodsOwnerId" type="number" min="1" required placeholder="156"></div>
    <div class="field"><label for="${prefix}-auth">API user type</label><select id="${prefix}-auth" name="authType"><option value="basic">Basic (user name and password)</option><option value="oauth">OAuth (client ID and secret)</option><option value="bearer">Bearer JWT (QuickShip API)</option></select></div>
    <div class="field"><label for="${prefix}-user">Client ID or user name</label><input id="${prefix}-user" name="username" type="text" placeholder="API post@aiak.no"></div>
    <div class="field"><label for="${prefix}-pass">Client secret, password or token</label><input id="${prefix}-pass" name="password" type="password" autocomplete="off" required placeholder="From the API user"></div>
  </div>`;
}

/** @param {import('../../lib/types.d.ts').Env} env @param {import('../../lib/types.d.ts').SessionData} session */
async function loadReaiWarehouses(env, session) {
  try {
    const raw = await reaiRequest(env, '/api/warehouses', { token: session.accessToken, tenantId: session.tenantId });
    return Array.isArray(raw)
      ? raw.filter((w) => w && !w.archived).map((w) => ({ id: Number(w.id), name: String(w.name) }))
      : [];
  } catch {
    return [];
  }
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
  const title = 'Ongoing WMS / QuickShip 3PL Sync';
  const lead = 'Continuous server-side sync between ReAI and Ongoing WMS (or QuickShip API): articles, bundle-expanded picking orders, Bring pickup points, tracking writeback, and stock levels.';

  if (pathname === basePath && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${basePath}/`, request.url), 301);
  if (pathname === `${basePath}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    let syncPanel = html``;
    if (session && session.tenantId > 0) {
      const [status, warehouses] = await Promise.all([
        syncStub(env, session.tenantId).getStatus(session.tenantId),
        loadReaiWarehouses(env, session),
      ]);
      syncPanel = renderSyncDashboard(status, warehouses);
    }
    const body = html`
      <section class="app-intro"><p class="eyebrow">3PL WAREHOUSE &amp; LOGISTICS (WMS)</p><h1>${title}</h1><p class="lead">${lead}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-ongoing-wms-web', clientName: `ReAI ${title} (Web)` })}
        ${syncPanel}
        ${reaiCard({
          title: 'Quick bundle simulation',
          body: html`<p>Preview how a two-bottle bundle expands into two warehouse pick lines without connecting a warehouse.</p>
            <button type="button" class="button secondary" hx-post="/app/ongoing-wms/order-sample" hx-target="#og-order-output">Run simulated sync</button>
            <div id="og-order-output" aria-live="polite"></div>`,
        })}
        ${reaiCard({
          eyebrow: 'AD-HOC ARTICLE IMPORT',
          title: 'Scan Ongoing WMS warehouse articles into ReAI',
          body: html`<p class="muted-note">One-off scan of existing Ongoing articles to create missing SKUs in ReAI.</p>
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
      { sku: 'MS-0227-202-500', name: 'Oliven® Premiér Selection 500 ml (2026-årgang)', price: 239.13, stock: 148, exists: true },
      { sku: 'MS-2741-202-500', name: 'Oliven® Golden Selection 500 ml (2026-årgang)', price: 338.26, stock: 64, exists: false },
      { sku: 'MS-0435-OLI', name: 'Olivens Handlenett Totebag', price: 100, stock: 22, exists: false },
    ], true));
  }

  try {
    const form = await request.formData();
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
    const stub = syncStub(env, session.tenantId);

    if (pathname === `${basePath}/sync/configure`) {
      const warehouses = await loadReaiWarehouses(env, session);
      try {
        const res = await stub.saveConfig(session.tenantId, session.accessToken, {
          warehouse: String(form.get('warehouse') ?? ''),
          apiBaseUrl: String(form.get('apiBaseUrl') ?? ''),
          goodsOwnerId: Number(form.get('goodsOwnerId') ?? '0'),
          authType: /** @type {'basic' | 'oauth' | 'bearer'} */ (String(form.get('authType') ?? 'basic')),
          username: String(form.get('username') ?? ''),
          password: String(form.get('password') ?? ''),
          ongoingWarehouseId: form.get('ongoingWarehouseId') ? Number(form.get('ongoingWarehouseId')) : null,
          reaiWarehouseId: form.get('reaiWarehouseId') ? Number(form.get('reaiWarehouseId')) : null,
          orderPrefix: String(form.get('orderPrefix') ?? 'REAI-'),
          transporterCode: String(form.get('transporterCode') ?? ''),
          transporterServiceCode: String(form.get('transporterServiceCode') ?? ''),
          intervalSeconds: Number(form.get('intervalSeconds') ?? '120'),
          syncArticles: form.get('syncArticles') === '1',
          syncOrders: form.get('syncOrders') === '1',
          syncFulfillments: form.get('syncFulfillments') === '1',
          syncInventory: form.get('syncInventory') === '1',
          enabled: true,
        });
        const status = await stub.getStatus(session.tenantId);
        const ownerSuffix = res.goodsOwnerName ? ` · ${res.goodsOwnerName}${res.isTrainingGoodsOwner ? ' (sandbox)' : ''}` : '';
        return htmlResponse(renderSyncDashboard(status, warehouses, `Connection verified${ownerSuffix} (${res.statusCount} statuses, ${res.warehouseCount} warehouse(s)). First sync scheduled.`));
      } catch (err) {
        const status = await stub.getStatus(session.tenantId);
        return htmlResponse(renderSyncDashboard(status, warehouses, undefined, err instanceof Error ? err.message : 'Failed to save configuration.'));
      }
    }

    if (pathname === `${basePath}/sync/run` || pathname === `${basePath}/sync/retry`) {
      const warehouses = await loadReaiWarehouses(env, session);
      const retryOrderId = pathname.endsWith('/retry') ? Number(form.get('orderId') ?? '0') : 0;
      try {
        const sum = await stub.triggerSync(session.tenantId, retryOrderId > 0 ? { retryOrderId } : {});
        const status = await stub.getStatus(session.tenantId);
        const note = `Synced: +${sum.articlesPushed} articles, +${sum.ordersPushed} orders pushed, +${sum.fulfillmentsSent} fulfillments (${sum.fulfillmentsConfirmed} booked), ${sum.inventoryAdjusted} stock adj.`;
        return htmlResponse(renderSyncDashboard(status, warehouses, sum.errors.length ? undefined : note, sum.errors.length ? sum.errors.join(' | ') : undefined));
      } catch (err) {
        const status = await stub.getStatus(session.tenantId);
        return htmlResponse(renderSyncDashboard(status, warehouses, undefined, err instanceof Error ? err.message : 'Sync failed.'));
      }
    }

    if (pathname === `${basePath}/sync/toggle`) {
      const enabled = String(form.get('enabled')) === 'true';
      await stub.setEnabled(session.tenantId, enabled);
      const [status, warehouses] = await Promise.all([stub.getStatus(session.tenantId), loadReaiWarehouses(env, session)]);
      return htmlResponse(renderSyncDashboard(status, warehouses, enabled ? 'Background sync resumed.' : 'Background sync paused.'));
    }

    if (pathname === `${basePath}/sync/disconnect`) {
      await stub.disconnect(session.tenantId);
      const [status, warehouses] = await Promise.all([stub.getStatus(session.tenantId), loadReaiWarehouses(env, session)]);
      return htmlResponse(renderSyncDashboard(status, warehouses, 'Disconnected and deleted stored credentials.'));
    }

    if (pathname === `${basePath}/scan`) {
      /** @type {import('./connection.js').OngoingCredentials} */
      const creds = {
        warehouse: String(form.get('warehouse') ?? ''),
        apiBaseUrl: String(form.get('apiBaseUrl') ?? ''),
        goodsOwnerId: String(form.get('goodsOwnerId') ?? ''),
        authType: String(form.get('authType') ?? 'basic'),
        username: String(form.get('username') ?? ''),
        password: String(form.get('password') ?? ''),
      };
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
