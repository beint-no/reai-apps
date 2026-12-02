// @ts-check
import { DurableObject } from 'cloudflare:workers';
import { connect, ongoingRequest } from './connection.js';
import { sealSecret, unsealSecret } from './crypto.js';
import { runFullSync } from './sync-engine.js';
import { HttpError } from '../../lib/http.js';
import { reaiAll, reaiRequest } from '../../lib/reai.js';

const MIN_INTERVAL_SECONDS = 60;
const MAX_INTERVAL_SECONDS = 3600;
const MAX_BACKOFF_SECONDS = 1800;

/**
 * @typedef {{
 *   warehouse?: string,
 *   apiBaseUrl?: string,
 *   goodsOwnerId: number,
 *   authType: 'basic' | 'oauth' | 'bearer',
 *   username?: string,
 *   password?: string,
 *   ongoingWarehouseId?: number | null,
 *   reaiWarehouseId?: number | null,
 *   orderPrefix?: string,
 *   transporterCode?: string,
 *   transporterServiceCode?: string,
 *   intervalSeconds?: number,
 *   syncArticles?: boolean,
 *   syncOrders?: boolean,
 *   syncFulfillments?: boolean,
 *   syncInventory?: boolean,
 *   enabled?: boolean,
 * }} SaveConfigInput
 *
 * @typedef {{
 *   configured: boolean,
 *   config: {
 *     tenantId: number,
 *     enabled: boolean,
 *     warehouse: string,
 *     apiBaseUrl: string,
 *     goodsOwnerId: number,
 *     authType: string,
 *     username: string,
 *     ongoingWarehouseId: number | null,
 *     reaiWarehouseId: number | null,
 *     orderPrefix: string,
 *     transporterCode: string,
 *     transporterServiceCode: string,
 *     intervalSeconds: number,
 *     syncArticles: boolean,
 *     syncOrders: boolean,
 *     syncFulfillments: boolean,
 *     syncInventory: boolean,
 *     consecutiveErrors: number,
 *     lastRunAt: string | null,
 *     lastError: string | null,
 *     lastSummary: import('./sync-engine.js').SyncRunSummary | null,
 *     updatedAt: string,
 *   } | null,
 *   nextAlarmAt: string | null,
 *   articleCount: number,
 *   orders: import('./sync-engine.js').OrderSyncRow[],
 *   logs: Array<{ id: number, createdAt: string, level: string, kind: string, message: string }>,
 * }} SyncStatusResponse
 */

/**
 * Per-tenant SQLite-backed Durable Object that runs the continuous ReAI <-> Ongoing WMS / QuickShip sync
 * via Durable Object Alarms. Stores ReAI and Ongoing credentials encrypted at rest (AES-256-GCM).
 * @extends {DurableObject<import('../../lib/types.d.ts').Env>}
 */
export class OngoingWmsSync extends DurableObject {
  /** @param {DurableObjectState} ctx @param {import('../../lib/types.d.ts').Env} env */
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.initSchema();
  }

  initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        tenant_id INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        warehouse TEXT NOT NULL DEFAULT '',
        api_base_url TEXT NOT NULL DEFAULT '',
        goods_owner_id INTEGER NOT NULL,
        auth_type TEXT NOT NULL DEFAULT 'basic',
        username TEXT NOT NULL DEFAULT '',
        encrypted_secret TEXT NOT NULL,
        encrypted_reai_token TEXT NOT NULL,
        ongoing_warehouse_id INTEGER,
        reai_warehouse_id INTEGER,
        order_prefix TEXT NOT NULL DEFAULT 'REAI-',
        transporter_code TEXT NOT NULL DEFAULT '',
        transporter_service_code TEXT NOT NULL DEFAULT '',
        interval_seconds INTEGER NOT NULL DEFAULT 120,
        sync_articles INTEGER NOT NULL DEFAULT 1,
        sync_orders INTEGER NOT NULL DEFAULT 1,
        sync_fulfillments INTEGER NOT NULL DEFAULT 1,
        sync_inventory INTEGER NOT NULL DEFAULT 0,
        consecutive_errors INTEGER NOT NULL DEFAULT 0,
        last_run_at TEXT,
        last_error TEXT,
        last_summary_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS article_sync (
        sku TEXT PRIMARY KEY,
        reai_variant_id INTEGER NOT NULL,
        ongoing_article_system_id INTEGER,
        content_hash TEXT NOT NULL,
        last_stock_synced INTEGER,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS order_sync (
        reai_order_id INTEGER PRIMARY KEY,
        reai_order_number TEXT NOT NULL,
        ongoing_order_number TEXT NOT NULL,
        ongoing_order_id INTEGER,
        state TEXT NOT NULL,
        ongoing_status_number INTEGER,
        ongoing_status_text TEXT NOT NULL DEFAULT '',
        carrier_code TEXT NOT NULL DEFAULT 'BRING',
        tracking_numbers_json TEXT NOT NULL DEFAULT '[]',
        tracking_url TEXT,
        reai_shipment_id INTEGER,
        fulfillment_seq INTEGER NOT NULL DEFAULT 0,
        line_specs_json TEXT NOT NULL DEFAULT '[]',
        fulfilled_by_order_line_json TEXT NOT NULL DEFAULT '{}',
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        level TEXT NOT NULL,
        kind TEXT NOT NULL,
        message TEXT NOT NULL
      );
    `);
  }

  /** @returns {any | null} */
  readConfigRow() {
    const rows = this.sql.exec('SELECT * FROM config WHERE id = 1').toArray();
    return rows[0] ?? null;
  }

  /** @returns {import('./sync-engine.js').SyncStore} */
  makeStore() {
    const sql = this.sql;
    return {
      getArticle(sku) {
        const r = sql.exec('SELECT * FROM article_sync WHERE sku = ?', sku).toArray()[0];
        if (!r) return null;
        return {
          sku: String(r.sku),
          reaiVariantId: Number(r.reai_variant_id),
          ongoingArticleSystemId: r.ongoing_article_system_id == null ? null : Number(r.ongoing_article_system_id),
          contentHash: String(r.content_hash),
          lastStockSynced: r.last_stock_synced == null ? null : Number(r.last_stock_synced),
          updatedAt: String(r.updated_at),
        };
      },
      upsertArticle(row) {
        sql.exec(
          `INSERT INTO article_sync (sku, reai_variant_id, ongoing_article_system_id, content_hash, last_stock_synced, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(sku) DO UPDATE SET
             reai_variant_id = excluded.reai_variant_id,
             ongoing_article_system_id = excluded.ongoing_article_system_id,
             content_hash = excluded.content_hash,
             last_stock_synced = excluded.last_stock_synced,
             updated_at = excluded.updated_at`,
          row.sku,
          row.reaiVariantId,
          row.ongoingArticleSystemId,
          row.contentHash,
          row.lastStockSynced,
          row.updatedAt,
        );
      },
      listOrderSyncs() {
        return sql.exec('SELECT * FROM order_sync ORDER BY reai_order_id DESC LIMIT 100').toArray().map(mapOrderSyncRow);
      },
      listActiveOrderSyncs() {
        return sql.exec(
          "SELECT * FROM order_sync WHERE state NOT IN ('FULFILLED_IN_REAI', 'CANCELLED', 'RETURNED') ORDER BY reai_order_id DESC",
        ).toArray().map(mapOrderSyncRow);
      },
      getOrderSync(reaiOrderId) {
        const r = sql.exec('SELECT * FROM order_sync WHERE reai_order_id = ?', reaiOrderId).toArray()[0];
        return r ? mapOrderSyncRow(r) : null;
      },
      upsertOrderSync(row) {
        sql.exec(
          `INSERT INTO order_sync (
             reai_order_id, reai_order_number, ongoing_order_number, ongoing_order_id, state,
             ongoing_status_number, ongoing_status_text, carrier_code, tracking_numbers_json,
             tracking_url, reai_shipment_id, fulfillment_seq, line_specs_json,
             fulfilled_by_order_line_json, last_error, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(reai_order_id) DO UPDATE SET
             reai_order_number = excluded.reai_order_number,
             ongoing_order_number = excluded.ongoing_order_number,
             ongoing_order_id = excluded.ongoing_order_id,
             state = excluded.state,
             ongoing_status_number = excluded.ongoing_status_number,
             ongoing_status_text = excluded.ongoing_status_text,
             carrier_code = excluded.carrier_code,
             tracking_numbers_json = excluded.tracking_numbers_json,
             tracking_url = excluded.tracking_url,
             reai_shipment_id = excluded.reai_shipment_id,
             fulfillment_seq = excluded.fulfillment_seq,
             line_specs_json = excluded.line_specs_json,
             fulfilled_by_order_line_json = excluded.fulfilled_by_order_line_json,
             last_error = excluded.last_error,
             updated_at = excluded.updated_at`,
          row.reaiOrderId,
          row.reaiOrderNumber,
          row.ongoingOrderNumber,
          row.ongoingOrderId,
          row.state,
          row.ongoingStatusNumber,
          row.ongoingStatusText,
          row.carrierCode,
          JSON.stringify(row.trackingNumbers),
          row.trackingUrl,
          row.reaiShipmentId,
          row.fulfillmentSeq,
          JSON.stringify(row.lineSpecs),
          JSON.stringify(row.fulfilledByOrderLine),
          row.lastError,
          row.updatedAt,
        );
      },
      appendLog(entry) {
        sql.exec(
          'INSERT INTO sync_log (created_at, level, kind, message) VALUES (?, ?, ?, ?)',
          new Date().toISOString(),
          entry.level,
          entry.kind,
          entry.message.slice(0, 600),
        );
        sql.exec('DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 100)');
      },
    };
  }

  /**
   * Returns safe dashboard status (never exposes secrets or tokens).
   * @param {number} tenantId
   * @returns {Promise<SyncStatusResponse>}
   */
  async getStatus(tenantId) {
    const row = this.readConfigRow();
    const alarm = await this.ctx.storage.getAlarm();
    const articleCount = Number(this.sql.exec('SELECT COUNT(*) AS c FROM article_sync').toArray()[0]?.c ?? 0);
    const orders = this.makeStore().listOrderSyncs();
    const logs = this.sql.exec('SELECT id, created_at, level, kind, message FROM sync_log ORDER BY id DESC LIMIT 25').toArray().map((r) => ({
      id: Number(r.id),
      createdAt: String(r.created_at),
      level: String(r.level),
      kind: String(r.kind),
      message: String(r.message),
    }));
    if (!row || Number(row.tenant_id) !== tenantId) {
      return {
        configured: false,
        config: null,
        nextAlarmAt: null,
        articleCount,
        orders: [],
        logs,
      };
    }
    return {
      configured: true,
      config: {
        tenantId: Number(row.tenant_id),
        enabled: Number(row.enabled) === 1,
        warehouse: String(row.warehouse),
        apiBaseUrl: String(row.api_base_url),
        goodsOwnerId: Number(row.goods_owner_id),
        authType: String(row.auth_type),
        username: String(row.username),
        ongoingWarehouseId: row.ongoing_warehouse_id == null ? null : Number(row.ongoing_warehouse_id),
        reaiWarehouseId: row.reai_warehouse_id == null ? null : Number(row.reai_warehouse_id),
        orderPrefix: String(row.order_prefix),
        transporterCode: String(row.transporter_code),
        transporterServiceCode: String(row.transporter_service_code),
        intervalSeconds: Number(row.interval_seconds),
        syncArticles: Number(row.sync_articles) === 1,
        syncOrders: Number(row.sync_orders) === 1,
        syncFulfillments: Number(row.sync_fulfillments) === 1,
        syncInventory: Number(row.sync_inventory) === 1,
        consecutiveErrors: Number(row.consecutive_errors),
        lastRunAt: row.last_run_at == null ? null : String(row.last_run_at),
        lastError: row.last_error == null ? null : String(row.last_error),
        lastSummary: row.last_summary_json ? JSON.parse(String(row.last_summary_json)) : null,
        updatedAt: String(row.updated_at),
      },
      nextAlarmAt: alarm ? new Date(alarm).toISOString() : null,
      articleCount,
      orders,
      logs,
    };
  }

  /**
   * Validates credentials live against Ongoing/QuickShip, encrypts and persists config, and schedules the alarm.
   * @param {number} tenantId
   * @param {string} reaiToken
   * @param {SaveConfigInput} input
   * @returns {Promise<{ ok: boolean, warehouseCount: number, statusCount: number, goodsOwnerName: string | null, isTrainingGoodsOwner: boolean }>}
   */
  async saveConfig(tenantId, reaiToken, input) {
    const existing = this.readConfigRow();
    const secretScope = `tenant:${tenantId}`;
    const rawPassword = (input.password ?? '').trim();
    const resolvedPassword = rawPassword || (existing ? await unsealSecret(this.env.SESSION_SECRET, secretScope, String(existing.encrypted_secret)) : '');
    if (!resolvedPassword) {
      throw new HttpError(400, 'Enter the API password, OAuth client secret, or bearer token.');
    }

    // Live connection test before persisting
    const api = await connect({
      warehouse: input.warehouse ?? '',
      apiBaseUrl: input.apiBaseUrl ?? '',
      goodsOwnerId: input.goodsOwnerId,
      authType: input.authType,
      username: input.username ?? '',
      password: resolvedPassword,
    }, 'goodsowner:articles:read goodsowner:orders:read', fetch);

    const [warehouses, statuses, contracts, goodsOwnersRes] = await Promise.all([
      ongoingRequest(`${api.baseUrl}/warehouses`, api.headers, fetch).catch(() => []),
      ongoingRequest(`${api.baseUrl}/orders/statuses`, api.headers, fetch),
      ongoingRequest(`${api.baseUrl}/transporterContracts?goodsOwnerId=${api.goodsOwnerId}`, api.headers, fetch).catch(() => []),
      ongoingRequest(`${api.baseUrl}/goodsOwners`, api.headers, fetch).catch(() => null),
    ]);
    const goodsOwnersList = Array.isArray(goodsOwnersRes?.goodsOwners)
      ? goodsOwnersRes.goodsOwners
      : (Array.isArray(goodsOwnersRes) ? goodsOwnersRes : []);
    const matchedOwner = goodsOwnersList.find((/** @type {any} */ g) => Number(g?.goodsOwnerId) === api.goodsOwnerId) ?? null;
    if (goodsOwnersList.length > 0 && !matchedOwner) {
      const available = goodsOwnersList.map((/** @type {any} */ g) => `${g.goodsOwnerId} (${g.goodsOwnerName ?? '?'})`).slice(0, 5).join(', ');
      throw new HttpError(400, `Goods Owner ID ${api.goodsOwnerId} is not accessible to this API user. Available: ${available}.`);
    }
    const goodsOwnerName = matchedOwner?.goodsOwnerName ? String(matchedOwner.goodsOwnerName).trim() : null;
    const isTrainingGoodsOwner = Boolean(matchedOwner?.isTrainingGoodsOwner);

    const intervalSeconds = Math.max(MIN_INTERVAL_SECONDS, Math.min(MAX_INTERVAL_SECONDS, Math.round(Number(input.intervalSeconds ?? 120) || 120)));
    const enabled = input.enabled !== false;
    const encryptedSecret = await sealSecret(this.env.SESSION_SECRET, secretScope, resolvedPassword);
    const encryptedReaiToken = await sealSecret(this.env.SESSION_SECRET, secretScope, reaiToken);
    const now = new Date().toISOString();

    const ongoingWarehouseId = input.ongoingWarehouseId && input.ongoingWarehouseId > 0
      ? input.ongoingWarehouseId
      : (Array.isArray(warehouses) && warehouses.length === 1 && warehouses[0]?.id ? Number(warehouses[0].id) : null);

    this.sql.exec(
      `INSERT INTO config (
         id, tenant_id, enabled, warehouse, api_base_url, goods_owner_id, auth_type, username,
         encrypted_secret, encrypted_reai_token, ongoing_warehouse_id, reai_warehouse_id,
         order_prefix, transporter_code, transporter_service_code, interval_seconds,
         sync_articles, sync_orders, sync_fulfillments, sync_inventory,
         consecutive_errors, last_error, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET
         tenant_id = excluded.tenant_id,
         enabled = excluded.enabled,
         warehouse = excluded.warehouse,
         api_base_url = excluded.api_base_url,
         goods_owner_id = excluded.goods_owner_id,
         auth_type = excluded.auth_type,
         username = excluded.username,
         encrypted_secret = excluded.encrypted_secret,
         encrypted_reai_token = excluded.encrypted_reai_token,
         ongoing_warehouse_id = excluded.ongoing_warehouse_id,
         reai_warehouse_id = excluded.reai_warehouse_id,
         order_prefix = excluded.order_prefix,
         transporter_code = excluded.transporter_code,
         transporter_service_code = excluded.transporter_service_code,
         interval_seconds = excluded.interval_seconds,
         sync_articles = excluded.sync_articles,
         sync_orders = excluded.sync_orders,
         sync_fulfillments = excluded.sync_fulfillments,
         sync_inventory = excluded.sync_inventory,
         consecutive_errors = 0,
         last_error = NULL,
         updated_at = excluded.updated_at`,
      tenantId,
      enabled ? 1 : 0,
      (input.warehouse ?? '').trim(),
      (input.apiBaseUrl ?? '').trim(),
      api.goodsOwnerId,
      input.authType,
      (input.username ?? '').trim(),
      encryptedSecret,
      encryptedReaiToken,
      ongoingWarehouseId,
      input.reaiWarehouseId && input.reaiWarehouseId > 0 ? input.reaiWarehouseId : null,
      (input.orderPrefix ?? 'REAI-').trim() || 'REAI-',
      (input.transporterCode ?? '').trim(),
      (input.transporterServiceCode ?? '').trim(),
      intervalSeconds,
      input.syncArticles === false ? 0 : 1,
      input.syncOrders === false ? 0 : 1,
      input.syncFulfillments === false ? 0 : 1,
      input.syncInventory === true ? 1 : 0,
      now,
    );

    const contractSummary = Array.isArray(contracts) && contracts.length > 0
      ? `, transporters: ${contracts.map((/** @type {any} */ c) => `${c.transporterCode ?? '?'}/${c.transporterServiceCode ?? ''}`).slice(0, 6).join(', ')}`
      : ', 0 transporter contracts configured yet';
    const ownerLabel = goodsOwnerName
      ? `${goodsOwnerName}${isTrainingGoodsOwner ? ' [sandbox]' : ''} (#${api.goodsOwnerId})`
      : `goodsOwnerId=${api.goodsOwnerId}`;
    const store = this.makeStore();
    store.appendLog({
      level: 'info',
      kind: 'config',
      message: `Verified connection to ${api.baseUrl} (${ownerLabel}, ${Array.isArray(statuses?.orderStatuses) ? statuses.orderStatuses.length : 0} order statuses, ${Array.isArray(warehouses) ? warehouses.length : 0} warehouse(s)${contractSummary}).`,
    });

    if (enabled) {
      await this.ctx.storage.setAlarm(Date.now() + 5_000);
    } else {
      await this.ctx.storage.deleteAlarm();
    }

    return {
      ok: true,
      warehouseCount: Array.isArray(warehouses) ? warehouses.length : 0,
      statusCount: Array.isArray(statuses?.orderStatuses) ? statuses.orderStatuses.length : 0,
      goodsOwnerName,
      isTrainingGoodsOwner,
    };
  }

  /**
   * Runs one full sync cycle immediately (serialized inside the Durable Object).
   * @param {number} tenantId
   * @param {{ onlySteps?: Array<'articles' | 'orders' | 'fulfillments' | 'inventory'>, retryOrderId?: number }} [opts]
   */
  async triggerSync(tenantId, opts = {}) {
    const row = this.readConfigRow();
    if (!row || Number(row.tenant_id) !== tenantId) {
      throw new HttpError(400, 'Save an Ongoing WMS connection first.');
    }
    return this.executeSync(row, opts);
  }

  /** @param {number} tenantId @param {boolean} enabled */
  async setEnabled(tenantId, enabled) {
    const row = this.readConfigRow();
    if (!row || Number(row.tenant_id) !== tenantId) throw new HttpError(400, 'No connection configured.');
    this.sql.exec('UPDATE config SET enabled = ?, consecutive_errors = 0, updated_at = ? WHERE id = 1', enabled ? 1 : 0, new Date().toISOString());
    if (enabled) {
      await this.ctx.storage.setAlarm(Date.now() + 5_000);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
    this.makeStore().appendLog({ level: 'info', kind: 'config', message: enabled ? 'Continuous sync resumed.' : 'Continuous sync paused.' });
    return { enabled };
  }

  /** @param {number} tenantId */
  async disconnect(tenantId) {
    const row = this.readConfigRow();
    if (row && Number(row.tenant_id) !== tenantId) throw new HttpError(403, 'Tenant mismatch.');
    await this.ctx.storage.deleteAlarm();
    this.sql.exec('DELETE FROM config');
    this.makeStore().appendLog({ level: 'warn', kind: 'config', message: 'Disconnected and wiped stored credentials.' });
    return { disconnected: true };
  }

  /** @override Cloudflare Durable Object alarm handler — runs continuously on schedule. */
  async alarm() {
    const row = this.readConfigRow();
    if (!row || Number(row.enabled) !== 1) return;
    await this.executeSync(row, { fromAlarm: true });
  }

  /**
   * @param {any} row
   * @param {{ fromAlarm?: boolean, onlySteps?: Array<'articles' | 'orders' | 'fulfillments' | 'inventory'>, retryOrderId?: number }} opts
   */
  async executeSync(row, opts) {
    const tenantId = Number(row.tenant_id);
    const secretScope = `tenant:${tenantId}`;
    const store = this.makeStore();
    const intervalSeconds = Math.max(MIN_INTERVAL_SECONDS, Number(row.interval_seconds) || 120);
    const enabled = Number(row.enabled) === 1;
    const now = new Date().toISOString();

    try {
      const [password, reaiToken] = await Promise.all([
        unsealSecret(this.env.SESSION_SECRET, secretScope, String(row.encrypted_secret)),
        unsealSecret(this.env.SESSION_SECRET, secretScope, String(row.encrypted_reai_token)),
      ]);

      /** @type {import('./sync-engine.js').SyncRuntimeConfig} */
      const cfg = {
        tenantId,
        warehouse: String(row.warehouse),
        apiBaseUrl: String(row.api_base_url),
        goodsOwnerId: Number(row.goods_owner_id),
        authType: /** @type {'basic' | 'oauth' | 'bearer'} */ (String(row.auth_type)),
        username: String(row.username),
        password,
        reaiToken,
        ongoingWarehouseId: row.ongoing_warehouse_id == null ? null : Number(row.ongoing_warehouse_id),
        reaiWarehouseId: row.reai_warehouse_id == null ? null : Number(row.reai_warehouse_id),
        orderPrefix: String(row.order_prefix),
        transporterCode: String(row.transporter_code),
        transporterServiceCode: String(row.transporter_service_code),
        syncArticles: Number(row.sync_articles) === 1,
        syncOrders: Number(row.sync_orders) === 1,
        syncFulfillments: Number(row.sync_fulfillments) === 1,
        syncInventory: Number(row.sync_inventory) === 1,
      };

      const env = this.env;
      /** @type {import('./sync-engine.js').ReaiClient} */
      const reai = {
        reaiGet: (path, query) => reaiRequest(env, path, { token: reaiToken, tenantId, ...(query ? { query } : {}) }),
        reaiAll: (path, query) => reaiAll(env, path, { token: reaiToken, tenantId, ...(query ? { query } : {}) }),
        reaiPost: (path, body) => reaiRequest(env, path, { token: reaiToken, tenantId, method: 'POST', body }),
      };

      const summary = await runFullSync(cfg, reai, store, {
        ...(opts.onlySteps ? { onlySteps: new Set(opts.onlySteps) } : {}),
        ...(opts.retryOrderId ? { retryOrderId: opts.retryOrderId } : {}),
      });

      const lastErr = summary.errors.length > 0 ? summary.errors.slice(0, 3).join(' | ') : null;
      const nextErrors = lastErr ? Number(row.consecutive_errors) + 1 : 0;
      this.sql.exec(
        'UPDATE config SET last_run_at = ?, last_error = ?, last_summary_json = ?, consecutive_errors = ?, updated_at = ? WHERE id = 1',
        now, lastErr, JSON.stringify(summary), nextErrors, now,
      );
      if (summary.articlesPushed || summary.ordersPushed || summary.fulfillmentsSent || summary.fulfillmentsConfirmed || summary.inventoryAdjusted || lastErr) {
        store.appendLog({
          level: lastErr ? 'warn' : 'info',
          kind: opts.fromAlarm ? 'alarm' : 'manual',
          message: `Sync done: +${summary.articlesPushed} articles, +${summary.ordersPushed} orders, +${summary.fulfillmentsSent} fulfillments (${summary.fulfillmentsConfirmed} booked), ${summary.inventoryAdjusted} stock adj${lastErr ? ` · errors: ${lastErr}` : ''}.`,
        });
      }

      if (enabled) {
        const delaySec = nextErrors > 0 ? Math.min(MAX_BACKOFF_SECONDS, intervalSeconds * Math.min(8, 2 ** nextErrors)) : intervalSeconds;
        await this.ctx.storage.setAlarm(Date.now() + delaySec * 1000);
      }
      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthRevoked = err instanceof HttpError && err.status === 401;
      const nextErrors = Number(row.consecutive_errors) + 1;
      this.sql.exec(
        'UPDATE config SET enabled = ?, last_run_at = ?, last_error = ?, consecutive_errors = ?, updated_at = ? WHERE id = 1',
        isAuthRevoked ? 0 : (enabled ? 1 : 0),
        now,
        msg,
        nextErrors,
        now,
      );
      store.appendLog({ level: 'error', kind: opts.fromAlarm ? 'alarm' : 'manual', message: msg });
      if (isAuthRevoked) {
        await this.ctx.storage.deleteAlarm();
      } else if (enabled) {
        const delaySec = Math.min(MAX_BACKOFF_SECONDS, intervalSeconds * Math.min(8, 2 ** nextErrors));
        await this.ctx.storage.setAlarm(Date.now() + delaySec * 1000);
      }
      if (!opts.fromAlarm) throw err;
      return {
        articlesPushed: 0, articlesSkipped: 0, ordersPushed: 0, ordersSkipped: 0,
        ordersUpdated: 0, fulfillmentsSent: 0, fulfillmentsConfirmed: 0, inventoryAdjusted: 0, errors: [msg],
      };
    }
  }
}

/**
 * @param {Record<string, unknown>} r
 * @returns {import('./sync-engine.js').OrderSyncRow}
 */
function mapOrderSyncRow(r) {
  return {
    reaiOrderId: Number(r.reai_order_id),
    reaiOrderNumber: String(r.reai_order_number),
    ongoingOrderNumber: String(r.ongoing_order_number),
    ongoingOrderId: r.ongoing_order_id == null ? null : Number(r.ongoing_order_id),
    state: /** @type {import('./sync-engine.js').OrderSyncRow['state']} */ (String(r.state)),
    ongoingStatusNumber: r.ongoing_status_number == null ? null : Number(r.ongoing_status_number),
    ongoingStatusText: String(r.ongoing_status_text ?? ''),
    carrierCode: String(r.carrier_code ?? 'BRING'),
    trackingNumbers: JSON.parse(String(r.tracking_numbers_json ?? '[]')),
    trackingUrl: r.tracking_url == null ? null : String(r.tracking_url),
    reaiShipmentId: r.reai_shipment_id == null ? null : Number(r.reai_shipment_id),
    fulfillmentSeq: Number(r.fulfillment_seq ?? 0),
    lineSpecs: JSON.parse(String(r.line_specs_json ?? '[]')),
    fulfilledByOrderLine: JSON.parse(String(r.fulfilled_by_order_line_json ?? '{}')),
    lastError: r.last_error == null ? null : String(r.last_error),
    updatedAt: String(r.updated_at),
  };
}
