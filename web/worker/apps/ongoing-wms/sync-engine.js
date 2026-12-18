// @ts-check
import { connect, ongoingRequest, parsePositiveInt } from './connection.js';
import { deterministicUuid, sha256Hex } from './crypto.js';

const ONGOING_PAGE_SIZE = 1000;
const ONGOING_MAX_PAGES = 10;
const ONGOING_ORDER_BATCH_SIZE = 50;
const ONGOING_MAX_BACKORDER_DEPTH = 5;
const DEFAULT_ORDER_PREFIX = 'REAI-';

/**
 * @typedef {{
 *   tenantId: number,
 *   warehouse: string,
 *   apiBaseUrl: string,
 *   goodsOwnerId: number,
 *   authType: 'basic' | 'oauth' | 'bearer',
 *   username: string,
 *   password: string,
 *   reaiToken: string,
 *   ongoingWarehouseId: number | null,
 *   reaiWarehouseId: number | null,
 *   orderPrefix: string,
 *   transporterCode: string,
 *   transporterServiceCode: string,
 *   syncArticles: boolean,
 *   syncOrders: boolean,
 *   syncFulfillments: boolean,
 *   syncInventory: boolean,
 * }} SyncRuntimeConfig
 *
 * @typedef {{
 *   sku: string,
 *   reaiVariantId: number,
 *   ongoingArticleSystemId: number | null,
 *   contentHash: string,
 *   lastStockSynced: number | null,
 *   updatedAt: string,
 * }} ArticleSyncRow
 *
 * @typedef {{
 *   orderLineId: number,
 *   variantId: number,
 *   sku: string,
 *   orderedQty: number,
 *   lineOrderedQty: number,
 *   bundleMultiplier: number,
 * }} TrackedLineSpec
 *
 * @typedef {{
 *   reaiOrderId: number,
 *   reaiOrderNumber: string,
 *   ongoingOrderNumber: string,
 *   ongoingOrderId: number | null,
 *   state: 'PUSHING' | 'SENT' | 'PICKING' | 'PARTIALLY_SHIPPED' | 'CAPTURE_PENDING' | 'FULFILLED_IN_REAI' | 'CANCELLED' | 'RETURNED' | 'ERROR',
 *   ongoingStatusNumber: number | null,
 *   ongoingStatusText: string,
 *   carrierCode: string,
 *   trackingNumbers: string[],
 *   trackingUrl: string | null,
 *   reaiShipmentId: number | null,
 *   fulfillmentSeq: number,
 *   lineSpecs: TrackedLineSpec[],
 *   fulfilledByOrderLine: Record<string, number>,
 *   lastError: string | null,
 *   updatedAt: string,
 * }} OrderSyncRow
 *
 * @typedef {{
 *   getArticle(sku: string): ArticleSyncRow | null,
 *   upsertArticle(row: ArticleSyncRow): void,
 *   listOrderSyncs(): OrderSyncRow[],
 *   listActiveOrderSyncs?(): OrderSyncRow[],
 *   getOrderSync(reaiOrderId: number): OrderSyncRow | null,
 *   upsertOrderSync(row: OrderSyncRow): void,
 *   appendLog(entry: { level: 'info' | 'warn' | 'error', kind: string, message: string, details?: unknown }): void,
 * }} SyncStore
 *
 * @typedef {{
 *   reaiGet<T = any>(path: string, query?: Record<string, string>): Promise<T>,
 *   reaiAll<T = any>(path: string, query?: Record<string, string>): Promise<T[]>,
 *   reaiPost<T = any>(path: string, body: unknown): Promise<T>,
 * }} ReaiClient
 *
 * @typedef {{
 *   articlesPushed: number,
 *   articlesSkipped: number,
 *   ordersPushed: number,
 *   ordersSkipped: number,
 *   ordersUpdated: number,
 *   fulfillmentsSent: number,
 *   fulfillmentsConfirmed: number,
 *   inventoryAdjusted: number,
 *   errors: string[],
 * }} SyncRunSummary
 */

/**
 * Extracts physical stock variants from ReAI `/api/products` (skipping archived, non-stock, and virtual bundles).
 * @param {any[]} products
 */
export function extractPhysicalStockVariants(products) {
  /** @type {Array<{ variantId: number, sku: string, name: string, barcode: string, weightKg: number | null, sellingPrice: number | null, costPrice: number | null }>} */
  const out = [];
  const seen = new Set();
  for (const p of products) {
    if (!p || p.archived === true || p.stockItem === false) continue;
    const productTitle = String(p.title ?? '').trim();
    for (const v of Array.isArray(p.variants) ? p.variants : []) {
      if (!v || v.archived === true) continue;
      if (Array.isArray(v.bundleItems) && v.bundleItems.length > 0) continue;
      const sku = String(v.sku ?? '').trim();
      if (!sku) continue;
      const key = sku.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const optionParts = v.options && typeof v.options === 'object' && !Array.isArray(v.options)
        ? Object.values(v.options).map((/** @type {any} */ val) => String(val ?? '').trim()).filter(Boolean)
        : (Array.isArray(v.optionValues)
          ? v.optionValues.map((/** @type {any} */ o) => String(o?.value ?? '').trim()).filter(Boolean)
          : []);
      const name = [productTitle, ...optionParts].filter(Boolean).join(' · ') || sku;
      const weightGrams = Number(v.weightGrams);
      const sellingPrice = Number(v.sellingPrice);
      const costPrice = Number(v.costPrice);
      const variantId = Number(v.variantId ?? v.id);
      if (!Number.isSafeInteger(variantId) || variantId <= 0) continue;
      out.push({
        variantId,
        sku,
        name: name.slice(0, 200),
        barcode: String(v.barcode ?? '').trim(),
        weightKg: Number.isFinite(weightGrams) && weightGrams > 0 ? Math.round((weightGrams / 1000) * 1000) / 1000 : null,
        sellingPrice: Number.isFinite(sellingPrice) && sellingPrice >= 0 ? sellingPrice : null,
        costPrice: Number.isFinite(costPrice) && costPrice > 0 ? costPrice : null,
      });
    }
  }
  return out;
}

/**
 * Builds an Ongoing `PostArticleModel` payload from a ReAI physical stock variant.
 * @param {number} goodsOwnerId
 * @param {{ sku: string, name: string, barcode: string, weightKg: number | null, sellingPrice: number | null, costPrice: number | null }} v
 */
export function buildOngoingArticlePayload(goodsOwnerId, v) {
  /** @type {Record<string, unknown>} */
  const body = {
    goodsOwnerId,
    articleNumber: v.sku,
    articleName: v.name,
    isStockArticle: true,
    isActive: true,
  };
  if (v.barcode) body.barCodeInfo = { barCode: v.barcode };
  if (v.weightKg !== null) {
    body.weight = v.weightKg;
    body.netWeight = v.weightKg;
  }
  if (v.sellingPrice !== null) body.customerPrice = v.sellingPrice;
  if (v.costPrice !== null) body.purchasePrice = v.costPrice;
  return body;
}

/**
 * Computes whole ReAI order-line quantities newly fulfilled in Ongoing, accounting accurately for bundles
 * whose single ReAI orderLineId expanded into multiple Ongoing component lines.
 * @param {TrackedLineSpec[]} lineSpecs
 * @param {Record<string, number>} alreadyFulfilledByOrderLine
 * @param {Array<{ rowNumber?: string | null, article?: { articleNumber?: string | null } | null, pickedNumberOfItems?: number | null }>} ongoingLines
 * @returns {Array<{ orderLineId: number, quantity: number }>}
 */
export function computeNewlyShippableOrderLines(lineSpecs, alreadyFulfilledByOrderLine, ongoingLines) {
  /** @type {Map<string, number>} */
  const pickedByRow = new Map();
  /** @type {Map<string, number>} */
  const pickedBySku = new Map();
  for (const ol of ongoingLines) {
    const picked = Number(ol.pickedNumberOfItems ?? 0);
    if (!Number.isFinite(picked) || picked <= 0) continue;
    const rn = String(ol.rowNumber ?? '').trim();
    if (rn) pickedByRow.set(rn, (pickedByRow.get(rn) ?? 0) + picked);
    const sku = String(ol.article?.articleNumber ?? '').trim().toLowerCase();
    if (sku) pickedBySku.set(sku, (pickedBySku.get(sku) ?? 0) + picked);
  }

  /** @type {Map<number, TrackedLineSpec[]>} */
  const byOrderLine = new Map();
  for (const spec of lineSpecs) {
    const list = byOrderLine.get(spec.orderLineId) ?? [];
    list.push(spec);
    byOrderLine.set(spec.orderLineId, list);
  }

  /** @type {Array<{ orderLineId: number, quantity: number }>} */
  const delta = [];
  for (const [orderLineId, specs] of byOrderLine.entries()) {
    let totalFulfilledUnits = Infinity;
    for (const spec of specs) {
      const rowKey = `${spec.orderLineId}-${spec.variantId}`;
      const picked = pickedByRow.has(rowKey)
        ? (pickedByRow.get(rowKey) ?? 0)
        : (specs.length === 1 ? (pickedBySku.get(spec.sku.toLowerCase()) ?? 0) : 0);
      const perUnit = spec.bundleMultiplier > 0 ? spec.bundleMultiplier : 1;
      const units = Math.floor((picked + 1e-9) / perUnit);
      if (units < totalFulfilledUnits) totalFulfilledUnits = units;
    }
    if (!Number.isFinite(totalFulfilledUnits) || totalFulfilledUnits <= 0) continue;
    const capped = Math.min(totalFulfilledUnits, Math.floor(specs[0]?.lineOrderedQty ?? totalFulfilledUnits));
    const prev = Number(alreadyFulfilledByOrderLine[String(orderLineId)] ?? 0);
    const add = capped - prev;
    if (add > 0) delta.push({ orderLineId, quantity: add });
  }
  return delta;
}

/**
 * Extracts tracking numbers and tracking URL from an Ongoing `GetOrderModel`.
 * @param {any} ongoingOrder
 * @returns {{ trackingNumbers: string[], trackingUrl: string | null }}
 */
export function extractOngoingTracking(ongoingOrder) {
  /** @type {string[]} */
  const numbers = [];
  const seen = new Set();
  /** @type {string | null} */
  let trackingUrl = null;
  /** @param {unknown} v */
  const addNum = (v) => {
    const s = String(v ?? '').trim();
    if (s && !seen.has(s)) { seen.add(s); numbers.push(s); }
  };
  /** @param {unknown} v */
  const addUrl = (v) => {
    const s = String(v ?? '').trim();
    if (!trackingUrl && s.startsWith('https://')) trackingUrl = s;
  };
  for (const t of Array.isArray(ongoingOrder?.tracking) ? ongoingOrder.tracking : []) {
    addNum(t?.waybill);
    addUrl(t?.trackingUrl);
  }
  for (const p of Array.isArray(ongoingOrder?.parcels) ? ongoingOrder.parcels : []) {
    if (p?.isReturnParcel) continue;
    addNum(p?.tracking?.waybill);
    addNum(p?.parcelNumber);
    addUrl(p?.tracking?.trackingUrl);
  }
  addNum(ongoingOrder?.shipmentInfo?.waybill);
  for (const sp of Array.isArray(ongoingOrder?.shipmentInfo?.parcels) ? ongoingOrder.shipmentInfo.parcels : []) {
    if (sp?.isReturnParcel) continue;
    addNum(sp?.parcelNumber);
  }
  addNum(ongoingOrder?.orderInfo?.wayBill);
  return { trackingNumbers: numbers, trackingUrl };
}

/**
 * Infers a clean uppercase ReAI carrier code (e.g. `BRING`, `POSTNORD`, `DHL`, `HELTHJEM`, `EXTERNAL`)
 * from Ongoing `GetOrderTransporter` (`code`, `transporterContract.transporterCode`, `transporterName`, `name`) + fallback.
 * @param {any} ongoingOrder
 * @param {string} fallbackCarrier
 */
export function inferCarrierCode(ongoingOrder, fallbackCarrier) {
  const tr = ongoingOrder?.transporter;
  const raw = String(
    tr?.code ||
    tr?.transporterContract?.transporterCode ||
    tr?.transporterCode ||
    tr?.transporterName ||
    tr?.name ||
    fallbackCarrier ||
    'EXTERNAL',
  ).trim().toUpperCase();
  if (raw.includes('BRING') || raw.includes('POSTEN')) return 'BRING';
  if (raw.includes('POSTNORD') || raw.includes('MYPACK')) return 'POSTNORD';
  if (raw.includes('DHL')) return 'DHL';
  if (raw.includes('HELTHJEM')) return 'HELTHJEM';
  if (raw.includes('INSTABOX')) return 'INSTABOX';
  if (raw.includes('PORTERBUDDY')) return 'PORTERBUDDY';
  if (raw.includes('UPS')) return 'UPS';
  if (raw.includes('FEDEX')) return 'FEDEX';
  if (raw.includes('GLS')) return 'GLS';
  const cleaned = raw.replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  return /^[A-Z][A-Z0-9_-]{0,31}$/.test(cleaned) ? cleaned : 'EXTERNAL';
}

/**
 * Builds a complete production `PostOrderModel` from ReAI picking detail, order detail, and checkout shipment snapshot.
 * @param {SyncRuntimeConfig} cfg
 * @param {{ picking: any, order: any, shipment: any | null, weightKgBySku?: Map<string, number> }} src
 */
export function buildOngoingOrderPayload(cfg, { picking, order, shipment, weightKgBySku }) {
  const orderId = Number(picking?.order?.id ?? order?.id);
  const orderNumberRaw = String(order?.number ?? picking?.order?.number ?? orderId).trim();
  const prefix = (cfg.orderPrefix ?? DEFAULT_ORDER_PREFIX).trim();
  const ongoingOrderNumber = `${prefix}${orderNumberRaw}`.slice(0, 50);
  const goodsOwnerOrderId = `reai:${cfg.tenantId}:${orderId}`;

  const deliveryDateRaw = String(order?.deliveryDate ?? picking?.order?.date ?? order?.date ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  const shipRec = shipment?.recipient ?? null;
  const delAddr = order?.deliveryAddress ?? null;

  const recipientName = String(
    shipRec?.name || delAddr?.recipientName || delAddr?.name || order?.customerName || picking?.order?.customerName || 'Customer',
  ).trim().slice(0, 150);
  const address1 = String(shipRec?.addressPart1 || delAddr?.addressPart1 || delAddr?.addressLine1 || '-').trim().slice(0, 255);
  const address2 = String(shipRec?.addressPart2 || delAddr?.addressPart2 || delAddr?.addressLine2 || '').trim().slice(0, 75);
  const postCode = String(shipRec?.postalCode || delAddr?.postalCode || '0001').trim().slice(0, 20);
  const city = String(shipRec?.city || delAddr?.city || 'Oslo').trim().slice(0, 40);
  const countryCode = String(shipRec?.countryCode || delAddr?.countryCode || 'NO').trim().toUpperCase().slice(0, 2);
  const countryStateCode = String(delAddr?.province ?? '').trim().slice(0, 50);

  const email = String(shipRec?.email || delAddr?.email || picking?.email || order?.customerEmail || '').trim();
  const phone = String(shipRec?.phone || delAddr?.mobile || picking?.phone || '').trim();
  const servicePointCode = String(shipment?.pickupProviderId ?? '').trim();
  const deliveryMethod = String(shipment?.deliveryMethod ?? '').trim().toLowerCase();
  const orderRemark = String(order?.comment ?? picking?.notes ?? order?.invoiceComment ?? '').trim().slice(0, 500);
  const deliveryInstruction = String(picking?.pickupInstructions ?? picking?.notes ?? '').trim().slice(0, 500);
  const warehouseInstruction = String(order?.internalComment ?? '').trim().slice(0, 500);
  const currencyCode = String(order?.currencyCode ?? 'NOK').trim().toUpperCase() || 'NOK';

  /** @type {Map<number, { quantity: number, unitPrice: number, lineTotal: number, lineNet: number, totalVat: number, vatRate: number | null, vatCode: string, discount: number }>} */
  const orderLineById = new Map();
  for (const ol of Array.isArray(order?.lines) ? order.lines : []) {
    if (ol?.id != null) {
      const qty = Number(ol.quantity ?? 0);
      const unitPrice = Number(ol.unitPrice ?? 0);
      const lineTotal = Number(ol.amounts?.totalAmount ?? ol.amounts?.total ?? ol.amounts?.totalExclVatAmount ?? ol.netAmount ?? 0);
      const lineNet = Number(ol.amounts?.totalExclVatAmount ?? ol.netAmount ?? (unitPrice * qty));
      const totalVat = Number(ol.amounts?.vat ?? ol.taxAmount ?? 0);
      const rawVatRate = ol.vatRate ?? ol.amounts?.vatRate;
      const vatRate = rawVatRate != null && Number.isFinite(Number(rawVatRate)) ? Number(rawVatRate) : null;
      orderLineById.set(Number(ol.id), {
        quantity: qty,
        unitPrice,
        lineTotal,
        lineNet,
        totalVat,
        vatRate,
        vatCode: String(ol.vatCode ?? '').trim(),
        discount: Number(ol.discount ?? 0),
      });
    }
  }

  // Count how many component lines belong to each orderLineId so prices are split cleanly without double-counting bundles
  /** @type {Map<number, number>} */
  const componentCountByOrderLine = new Map();
  for (const line of Array.isArray(picking?.lines) ? picking.lines : []) {
    const olId = Number(line.orderLineId);
    componentCountByOrderLine.set(olId, (componentCountByOrderLine.get(olId) ?? 0) + 1);
  }

  /** @type {TrackedLineSpec[]} */
  const lineSpecs = [];
  const seenRows = new Set();
  const ongoingOrderLines = [];
  for (const line of Array.isArray(picking?.lines) ? picking.lines : []) {
    const orderLineId = Number(line.orderLineId);
    const variantId = Number(line.variantId);
    const sku = String(line.sku ?? '').trim();
    const qty = Number(line.quantity);
    if (!sku || !Number.isFinite(qty) || qty <= 0) {
      throw new Error(`Order ${orderNumberRaw} has a pick line without a valid SKU or quantity.`);
    }
    const rowNumber = `${orderLineId}-${variantId}`;
    if (seenRows.has(rowNumber)) continue;
    seenRows.add(rowNumber);

    const olMeta = orderLineById.get(orderLineId);
    const lineOrderedQty = olMeta?.quantity || qty;
    const bundleMultiplier = lineOrderedQty > 0 ? qty / lineOrderedQty : 1;
    lineSpecs.push({
      orderLineId,
      variantId,
      sku,
      orderedQty: qty,
      lineOrderedQty,
      bundleMultiplier,
    });
    /** @type {Record<string, unknown>} */
    const ogLine = {
      rowNumber,
      articleNumber: sku,
      numberOfItems: qty,
      shouldBePicked: true,
    };
    if (line.bundleTitle) ogLine.comment = `Bundle: ${String(line.bundleTitle).slice(0, 120)}`;
    const unitWeightKg = weightKgBySku?.get(sku.toLowerCase());
    if (unitWeightKg && unitWeightKg > 0) {
      ogLine.weight = Math.round(unitWeightKg * qty * 1000) / 1000;
    }
    if (olMeta && (olMeta.lineTotal > 0 || olMeta.unitPrice > 0)) {
      const split = Math.max(1, componentCountByOrderLine.get(orderLineId) ?? 1);
      const unitCustomerPrice = Math.round(((olMeta.lineTotal > 0 ? olMeta.lineTotal : olMeta.unitPrice * lineOrderedQty) / (qty * split)) * 100) / 100;
      const lineTotalNet = Math.round(((olMeta.lineNet > 0 ? olMeta.lineNet : olMeta.unitPrice * lineOrderedQty) / split) * 100) / 100;
      ogLine.prices = {
        linePrice: lineTotalNet,
        customerLinePrice: unitCustomerPrice,
        currencyCode,
        ...(olMeta.discount > 0 ? { discountPercentage: olMeta.discount } : {}),
        ...(olMeta.totalVat > 0 ? { totalVat: Math.round((olMeta.totalVat / split) * 100) / 100 } : {}),
      };
      if (olMeta.vatRate !== null && olMeta.vatRate >= 0) {
        ogLine.vat = {
          percent: olMeta.vatRate,
          ...(olMeta.vatCode ? { code: olMeta.vatCode } : {}),
        };
      }
      if (countryCode !== 'NO') {
        ogLine.lineTotalCustomsValue = Math.round(unitCustomerPrice * qty * 100) / 100;
      }
    }
    ongoingOrderLines.push(ogLine);
  }
  if (ongoingOrderLines.length === 0) {
    throw new Error(`Order ${orderNumberRaw} has no physical pick lines.`);
  }

  /** @type {Record<string, unknown>} */
  const consigneeAdvanced = {};
  if (email) consigneeAdvanced.emailNotification = { toBeNotified: true, value: email };
  if (phone) {
    consigneeAdvanced.smsNotification = { toBeNotified: true, value: phone };
    consigneeAdvanced.telephoneNotification = { toBeNotified: false, value: phone };
  }

  /** @type {Record<string, unknown>} */
  const consignee = {
    name: recipientName,
    address1,
    postCode,
    city,
    countryCode,
  };
  if (address2) consignee.address2 = address2;
  if (countryStateCode) consignee.countryStateCode = countryStateCode;
  const customerNumber = String(order?.customerNumber ?? (order?.customerId != null ? order.customerId : '')).trim();
  if (customerNumber) consignee.customerNumber = customerNumber.slice(0, 50);
  if (Object.keys(consigneeAdvanced).length > 0) consignee.advanced = consigneeAdvanced;

  const customerTotal = Number(order?.amounts?.totalAmount ?? order?.amounts?.total ?? order?.amounts?.gross ?? 0);
  const freightPrice = Number(shipment?.customerCharge?.amount ?? 0);
  const referenceNumber = String(order?.buyerReference ?? orderNumberRaw).trim().slice(0, 100);

  /** @type {Record<string, unknown>} */
  const payload = {
    goodsOwnerId: cfg.goodsOwnerId,
    orderNumber: ongoingOrderNumber,
    goodsOwnerOrderId,
    referenceNumber,
    deliveryDate: `${deliveryDateRaw}T00:00:00Z`,
    languageCode: countryCode === 'NO' ? 'NO' : 'EN',
    marketPlace: { marketPlace: 'ReAI', marketPlaceOrderNumber: orderNumberRaw },
    consignee,
    orderLines: ongoingOrderLines,
  };
  if (Number.isFinite(customerTotal) && customerTotal > 0) payload.customerPrice = Math.round(customerTotal * 100) / 100;
  if (Number.isFinite(freightPrice) && freightPrice > 0) payload.freightPrice = Math.round(freightPrice * 100) / 100;
  if (countryCode !== 'NO') payload.customsInfo = { customsValueCurrencyCode: currencyCode };
  if (cfg.ongoingWarehouseId && cfg.ongoingWarehouseId > 0) payload.warehouseId = cfg.ongoingWarehouseId;
  if (servicePointCode) payload.servicePointCode = servicePointCode;
  if (deliveryMethod === 'parcel_locker') payload.transporterAddons = { parcelLocker: true };
  if (email) payload.emailNotification = { toBeNotified: true, value: email };
  if (phone) payload.smsNotification = { toBeNotified: true, value: phone };
  if (orderRemark) payload.orderRemark = orderRemark;
  if (deliveryInstruction) payload.deliveryInstruction = deliveryInstruction;
  if (warehouseInstruction) payload.warehouseInstruction = warehouseInstruction;
  if (cfg.transporterCode) {
    /** @type {Record<string, string>} */
    const transporter = { transporterCode: cfg.transporterCode };
    const shipCarrier = String(shipment?.carrierCode ?? '').trim().toUpperCase();
    const shipProductCode = String(shipment?.productCode ?? '').trim();
    const serviceCode = cfg.transporterServiceCode ||
      (shipProductCode && (!shipCarrier || cfg.transporterCode.toUpperCase().includes(shipCarrier)) ? shipProductCode : '');
    if (serviceCode) transporter.transporterServiceCode = serviceCode;
    payload.transporter = transporter;
  }

  return {
    ongoingOrderNumber,
    goodsOwnerOrderId,
    carrierCode: String(shipment?.carrierCode ?? 'BRING').toUpperCase(),
    lineSpecs,
    payload,
  };
}

/**
 * Resolves a non-negative integer sellable stock count from Ongoing `inventoryInfo` or `inventoryPerWarehouse` entry.
 * Prefers `availableForSaleNumberOfItems` (clamped >= 0) because Ongoing's `sellableNumberOfItems` goes negative when
 * open orders exceed stock on hand.
 * @param {any} inv
 * @returns {number | null}
 */
export function resolveNonNegativeStock(inv) {
  if (!inv || typeof inv !== 'object') return null;
  if (inv.availableForSaleNumberOfItems != null && Number.isFinite(Number(inv.availableForSaleNumberOfItems))) {
    return Math.max(0, Math.round(Number(inv.availableForSaleNumberOfItems)));
  }
  const raw = inv.sellableNumberOfItems ?? inv.numberOfItems;
  if (raw == null || !Number.isFinite(Number(raw))) return null;
  return Math.max(0, Math.round(Number(raw)));
}

/**
 * Lists all Ongoing articles for a goods owner using documented `articleSystemIdFrom` pagination.
 * @param {string} baseUrl
 * @param {number} goodsOwnerId
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
export async function fetchAllOngoingArticles(baseUrl, goodsOwnerId, headers, fetchImpl = fetch) {
  /** @type {any[]} */
  const all = [];
  let from = 0;
  for (let page = 0; page < ONGOING_MAX_PAGES; page++) {
    const url = new URL(`${baseUrl}/articles`);
    url.searchParams.set('goodsOwnerId', String(goodsOwnerId));
    url.searchParams.set('articleSystemIdFrom', String(from));
    url.searchParams.set('maxArticlesToGet', String(ONGOING_PAGE_SIZE));
    const items = await ongoingRequest(url.toString(), headers, fetchImpl);
    const list = Array.isArray(items) ? items : [];
    all.push(...list);
    if (list.length < ONGOING_PAGE_SIZE) return all;
    const next = Math.max(...list.map((a) => Number(a?.articleSystemId ?? 0))) + 1;
    if (!(next > from)) break;
    from = next;
  }
  return all;
}

/**
 * Lists warehouse-scoped inventory from Ongoing `GET /articles/inventoryPerWarehouse` using `articleSystemIdFrom` pagination.
 * @param {string} baseUrl
 * @param {number} goodsOwnerId
 * @param {number} warehouseId
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<Map<string, number>>} SKU (lowercase) -> non-negative available-for-sale stock
 */
export async function fetchOngoingInventoryPerWarehouse(baseUrl, goodsOwnerId, warehouseId, headers, fetchImpl = fetch) {
  /** @type {Map<string, number>} */
  const stockBySku = new Map();
  let from = 0;
  for (let page = 0; page < ONGOING_MAX_PAGES; page++) {
    const url = new URL(`${baseUrl}/articles/inventoryPerWarehouse`);
    url.searchParams.set('goodsOwnerId', String(goodsOwnerId));
    url.searchParams.set('warehouseIds', String(warehouseId));
    url.searchParams.set('articleSystemIdFrom', String(from));
    url.searchParams.set('maxArticlesToGet', String(ONGOING_PAGE_SIZE));
    const items = await ongoingRequest(url.toString(), headers, fetchImpl);
    const list = Array.isArray(items) ? items : [];
    for (const a of list) {
      const sku = String(a?.articleNumber ?? '').trim().toLowerCase();
      if (!sku) continue;
      const perWh = Array.isArray(a?.inventoryPerWarehouse) ? a.inventoryPerWarehouse : [];
      const whEntry = perWh.find((/** @type {any} */ w) => Number(w?.warehouseId) === warehouseId) ?? perWh[0];
      const stock = resolveNonNegativeStock(whEntry);
      if (stock !== null) stockBySku.set(sku, stock);
    }
    if (list.length < ONGOING_PAGE_SIZE) return stockBySku;
    const next = Math.max(...list.map((a) => Number(a?.articleSystemId ?? 0))) + 1;
    if (!(next > from)) break;
    from = next;
  }
  return stockBySku;
}

/**
 * Batch-fetches Ongoing orders by `orderNumbers` (chunks of 50) to avoid N+1 requests and Worker subrequest limits.
 * @param {string} baseUrl
 * @param {number} goodsOwnerId
 * @param {string[]} orderNumbers
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<{ byOrderId: Map<number, any>, byOrderNumber: Map<string, any> }>}
 */
async function batchFetchOngoingOrders(baseUrl, goodsOwnerId, orderNumbers, headers, fetchImpl) {
  /** @type {Map<number, any>} */
  const byOrderId = new Map();
  /** @type {Map<string, any>} */
  const byOrderNumber = new Map();
  const unique = [...new Set(orderNumbers.map((s) => s.trim()).filter(Boolean))];
  for (let i = 0; i < unique.length; i += ONGOING_ORDER_BATCH_SIZE) {
    const chunk = unique.slice(i, i + ONGOING_ORDER_BATCH_SIZE);
    const url = new URL(`${baseUrl}/orders`);
    url.searchParams.set('goodsOwnerId', String(goodsOwnerId));
    for (const num of chunk) url.searchParams.append('orderNumbers', num);
    try {
      const res = await ongoingRequest(url.toString(), headers, fetchImpl);
      if (!Array.isArray(res)) continue;
      for (const o of res) {
        const oid = parsePositiveInt(o?.orderInfo?.orderId);
        if (oid) byOrderId.set(oid, o);
        const onum = String(o?.orderInfo?.orderNumber ?? '').trim();
        if (onum) byOrderNumber.set(onum, o);
      }
    } catch {
      // Fall back to per-order GET /orders/{id} in caller.
    }
  }
  return { byOrderId, byOrderNumber };
}

/**
 * Walks Ongoing's child backorder chain (`GET /orders?backOrderForOrderId=...`) created on partial shipments (restordre).
 * @param {string} baseUrl
 * @param {number} goodsOwnerId
 * @param {number} rootOrderId
 * @param {Record<string, string>} headers
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 * @returns {Promise<any[]>}
 */
async function fetchOngoingBackorderChain(baseUrl, goodsOwnerId, rootOrderId, headers, fetchImpl) {
  /** @type {any[]} */
  const children = [];
  const seen = new Set([rootOrderId]);
  const queue = [rootOrderId];
  while (queue.length > 0 && children.length < ONGOING_MAX_BACKORDER_DEPTH) {
    const parentId = queue.shift();
    if (!parentId) break;
    const url = new URL(`${baseUrl}/orders`);
    url.searchParams.set('goodsOwnerId', String(goodsOwnerId));
    url.searchParams.set('backOrderForOrderId', String(parentId));
    try {
      const res = await ongoingRequest(url.toString(), headers, fetchImpl);
      if (!Array.isArray(res)) continue;
      for (const o of res) {
        const cid = parsePositiveInt(o?.orderInfo?.orderId);
        if (!cid || seen.has(cid)) continue;
        seen.add(cid);
        children.push(o);
        queue.push(cid);
        if (children.length >= ONGOING_MAX_BACKORDER_DEPTH) break;
      }
    } catch {
      break;
    }
  }
  return children;
}

/**
 * Runs one full, idempotent sync cycle:
 * 1. Articles (ReAI -> Ongoing)
 * 2. Shipping Orders (ReAI -> Ongoing, with bundle expansion & Bring pickup point)
 * 3. Fulfillments & Tracking (Ongoing -> ReAI external-fulfillments API, with capture_pending polling)
 * 4. Stock levels (Ongoing -> ReAI warehouse inventory adjust, optional)
 *
 * @param {SyncRuntimeConfig} cfg
 * @param {ReaiClient} reai
 * @param {SyncStore} store
 * @param {{ fetchImpl?: import('../../lib/api-http.js').FetchLike, onlySteps?: Set<'articles' | 'orders' | 'fulfillments' | 'inventory'>, retryOrderId?: number }} [opts]
 * @returns {Promise<SyncRunSummary>}
 */
export async function runFullSync(cfg, reai, store, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const allow = (/** @type {'articles' | 'orders' | 'fulfillments' | 'inventory'} */ step) =>
    !opts.onlySteps || opts.onlySteps.has(step);

  /** @type {SyncRunSummary} */
  const summary = {
    articlesPushed: 0,
    articlesSkipped: 0,
    ordersPushed: 0,
    ordersSkipped: 0,
    ordersUpdated: 0,
    fulfillmentsSent: 0,
    fulfillmentsConfirmed: 0,
    inventoryAdjusted: 0,
    errors: [],
  };

  const api = await connect(
    {
      warehouse: cfg.warehouse,
      apiBaseUrl: cfg.apiBaseUrl,
      goodsOwnerId: cfg.goodsOwnerId,
      authType: cfg.authType,
      username: cfg.username,
      password: cfg.password,
    },
    'goodsowner:articles:read goodsowner:articles:write goodsowner:orders:read goodsowner:orders:write',
    fetchImpl,
  );

  /** @type {Map<string, ReturnType<typeof extractPhysicalStockVariants>[number]>} */
  const variantBySku = new Map();
  let productsLoaded = false;
  const ensureProductsLoaded = async () => {
    if (productsLoaded) return;
    const rawProducts = await reai.reaiAll('/api/products', { archived: 'false' });
    for (const v of extractPhysicalStockVariants(rawProducts)) {
      variantBySku.set(v.sku.toLowerCase(), v);
    }
    productsLoaded = true;
  };

  /** @param {string} sku */
  const ensureArticleSynced = async (sku) => {
    await ensureProductsLoaded();
    const v = variantBySku.get(sku.toLowerCase());
    if (!v) return;
    const payload = buildOngoingArticlePayload(api.goodsOwnerId, v);
    const hash = await sha256Hex(payload);
    const existing = store.getArticle(v.sku);
    if (existing && existing.contentHash === hash && existing.ongoingArticleSystemId) {
      summary.articlesSkipped++;
      return;
    }
    const res = await ongoingRequest(`${api.baseUrl}/articles`, api.headers, fetchImpl, { method: 'PUT', body: payload });
    const articleSystemId = parsePositiveInt(res?.articleSystemId) ?? existing?.ongoingArticleSystemId ?? null;
    if (!articleSystemId) {
      throw new Error(`Ongoing WMS did not return a valid articleSystemId for ${v.sku}: ${String(res?.message ?? 'unknown error')}`);
    }
    store.upsertArticle({
      sku: v.sku,
      reaiVariantId: v.variantId,
      ongoingArticleSystemId: articleSystemId,
      contentHash: hash,
      lastStockSynced: existing?.lastStockSynced ?? null,
      updatedAt: new Date().toISOString(),
    });
    summary.articlesPushed++;
  };

  // 1. Sync Articles (ReAI -> Ongoing)
  if (cfg.syncArticles && allow('articles')) {
    try {
      await ensureProductsLoaded();
      for (const v of variantBySku.values()) {
        try {
          await ensureArticleSynced(v.sku);
        } catch (err) {
          const msg = `Article ${v.sku}: ${err instanceof Error ? err.message : String(err)}`;
          summary.errors.push(msg);
          store.appendLog({ level: 'error', kind: 'article', message: msg });
        }
      }
    } catch (err) {
      const msg = `Article sync failed: ${err instanceof Error ? err.message : String(err)}`;
      summary.errors.push(msg);
      store.appendLog({ level: 'error', kind: 'article', message: msg });
    }
  }

  // Track currently open ReAI shipping order IDs so Step 3 avoids unnecessary ReAI GET /api/orders/{id} calls
  /** @type {Set<number> | null} */
  let openReaiShippingOrderIds = null;

  // 2. Push Shipping Orders (ReAI -> Ongoing)
  if (cfg.syncOrders && allow('orders')) {
    try {
      const queue = await reai.reaiAll('/api/app-commerce/orders', { delivery: 'shipping' });
      openReaiShippingOrderIds = new Set();
      for (const item of queue) {
        const orderId = parsePositiveInt(item?.id);
        if (!orderId) continue;
        openReaiShippingOrderIds.add(orderId);
        if (opts.retryOrderId && opts.retryOrderId !== orderId) continue;

        const existing = store.getOrderSync(orderId);
        if (existing && existing.state !== 'ERROR' && existing.state !== 'PUSHING') {
          summary.ordersSkipped++;
          continue;
        }
        if (existing && existing.ongoingOrderId && existing.state === 'ERROR') {
          // Already exists in Ongoing; let fulfillment polling handle it.
          continue;
        }

        try {
          const [picking, order, shipmentsPage] = await Promise.all([
            reai.reaiGet(`/api/app-commerce/orders/${orderId}`),
            reai.reaiGet(`/api/orders/${orderId}`),
            reai.reaiGet('/api/shipments', { orderId: String(orderId), pageSize: '10' }).catch(() => ({ items: [] })),
          ]);

          let checkoutShipment = null;
          const shipmentItems = Array.isArray(shipmentsPage?.items) ? shipmentsPage.items : [];
          const candidate = shipmentItems.find((/** @type {any} */ s) => s?.status === 'prepared' || s?.status === 'failed' || s?.status === 'capture_pending');
          if (candidate?.id) {
            checkoutShipment = await reai.reaiGet(`/api/shipments/${candidate.id}`).catch(() => null);
          }

          await ensureProductsLoaded();
          /** @type {Map<string, number>} */
          const weightKgBySku = new Map();
          for (const [k, v] of variantBySku.entries()) {
            if (v.weightKg !== null) weightKgBySku.set(k, v.weightKg);
          }

          const built = buildOngoingOrderPayload(cfg, { picking, order, shipment: checkoutShipment, weightKgBySku });

          // Ensure every component SKU exists in Ongoing before PUT /orders
          for (const spec of built.lineSpecs) {
            const art = store.getArticle(spec.sku);
            if (!art || !art.ongoingArticleSystemId) {
              await ensureArticleSynced(spec.sku);
            }
          }

          // Lookup-first idempotency in Ongoing
          const lookupUrl = `${api.baseUrl}/orders?${new URLSearchParams({ goodsOwnerId: String(api.goodsOwnerId), orderNumber: built.ongoingOrderNumber })}`;
          const found = await ongoingRequest(lookupUrl, api.headers, fetchImpl);
          let ogOrder = Array.isArray(found) && found.length === 1 ? found[0] : null;
          let ongoingOrderId = parsePositiveInt(ogOrder?.orderInfo?.orderId);

          if (!ongoingOrderId) {
            const receipt = await ongoingRequest(`${api.baseUrl}/orders`, api.headers, fetchImpl, { method: 'PUT', body: built.payload });
            ongoingOrderId = parsePositiveInt(receipt?.orderId);
            if (!ongoingOrderId) {
              const detail = typeof receipt?.message === 'string' && receipt.message.trim() ? `: ${receipt.message.trim()}` : '';
              throw new Error(`Ongoing did not return a valid orderId for ${built.ongoingOrderNumber}${detail}.`);
            }
            const verified = await ongoingRequest(lookupUrl, api.headers, fetchImpl);
            ogOrder = Array.isArray(verified) && verified.length === 1 ? verified[0] : null;
          }

          const statusNum = parsePositiveInt(ogOrder?.orderInfo?.orderStatus?.number) ?? 300;
          const statusText = String(ogOrder?.orderInfo?.orderStatus?.text ?? 'Sent');
          store.upsertOrderSync({
            reaiOrderId: orderId,
            reaiOrderNumber: String(order?.number ?? picking?.order?.number ?? orderId),
            ongoingOrderNumber: built.ongoingOrderNumber,
            ongoingOrderId,
            state: 'SENT',
            ongoingStatusNumber: statusNum,
            ongoingStatusText: statusText,
            carrierCode: built.carrierCode,
            trackingNumbers: [],
            trackingUrl: null,
            reaiShipmentId: parsePositiveInt(checkoutShipment?.id),
            fulfillmentSeq: existing?.fulfillmentSeq ?? 0,
            lineSpecs: built.lineSpecs,
            fulfilledByOrderLine: existing?.fulfilledByOrderLine ?? {},
            lastError: null,
            updatedAt: new Date().toISOString(),
          });
          summary.ordersPushed++;
          store.appendLog({
            level: 'info',
            kind: 'order-push',
            message: `Pushed order ${built.ongoingOrderNumber} (ReAI #${orderId}) -> Ongoing #${ongoingOrderId} (${built.lineSpecs.length} pick line(s)).`,
          });
        } catch (err) {
          const msg = `Push order #${orderId}: ${err instanceof Error ? err.message : String(err)}`;
          summary.errors.push(msg);
          store.upsertOrderSync({
            reaiOrderId: orderId,
            reaiOrderNumber: String(item?.number ?? orderId),
            ongoingOrderNumber: `${(cfg.orderPrefix ?? DEFAULT_ORDER_PREFIX).trim()}${item?.number ?? orderId}`,
            ongoingOrderId: existing?.ongoingOrderId ?? null,
            state: 'ERROR',
            ongoingStatusNumber: existing?.ongoingStatusNumber ?? null,
            ongoingStatusText: existing?.ongoingStatusText ?? 'Push failed',
            carrierCode: existing?.carrierCode ?? 'BRING',
            trackingNumbers: existing?.trackingNumbers ?? [],
            trackingUrl: existing?.trackingUrl ?? null,
            reaiShipmentId: existing?.reaiShipmentId ?? null,
            fulfillmentSeq: existing?.fulfillmentSeq ?? 0,
            lineSpecs: existing?.lineSpecs ?? [],
            fulfilledByOrderLine: existing?.fulfilledByOrderLine ?? {},
            lastError: err instanceof Error ? err.message : String(err),
            updatedAt: new Date().toISOString(),
          });
          store.appendLog({ level: 'error', kind: 'order-push', message: msg });
        }
      }
    } catch (err) {
      const msg = `Order queue scan failed: ${err instanceof Error ? err.message : String(err)}`;
      summary.errors.push(msg);
      store.appendLog({ level: 'error', kind: 'order-push', message: msg });
    }
  }

  // 3. Poll Ongoing Orders & Write Back Fulfillments / Tracking to ReAI
  if (cfg.syncFulfillments && allow('fulfillments')) {
    const activeRows = store.listActiveOrderSyncs ? store.listActiveOrderSyncs() : store.listOrderSyncs();
    const tracked = activeRows.filter(
      (row) => row.ongoingOrderId && row.state !== 'FULFILLED_IN_REAI' && row.state !== 'CANCELLED' && row.state !== 'RETURNED',
    );
    const pollTargets = tracked.filter((row) => !opts.retryOrderId || opts.retryOrderId === row.reaiOrderId);
    const nonCaptureTargets = pollTargets.filter((row) => !(row.state === 'CAPTURE_PENDING' && row.reaiShipmentId));

    // Batch-fetch via GET /orders?orderNumbers=... when polling 2+ orders to avoid N+1 requests
    const batchResult = nonCaptureTargets.length >= 2
      ? await batchFetchOngoingOrders(
          api.baseUrl,
          api.goodsOwnerId,
          nonCaptureTargets.map((r) => r.ongoingOrderNumber),
          api.headers,
          fetchImpl,
        )
      : { byOrderId: new Map(), byOrderNumber: new Map() };

    for (const row of pollTargets) {
      try {
        // If ReAI is waiting on Adyen payment capture, check the ReAI shipment first!
        if (row.state === 'CAPTURE_PENDING' && row.reaiShipmentId) {
          const reaiShip = await reai.reaiGet(`/api/shipments/${row.reaiShipmentId}`);
          if (reaiShip?.status === 'booked') {
            const allDone = isOrderFullyFulfilled(row.lineSpecs, row.fulfilledByOrderLine);
            store.upsertOrderSync({
              ...row,
              state: allDone ? 'FULFILLED_IN_REAI' : 'PARTIALLY_SHIPPED',
              lastError: null,
              updatedAt: new Date().toISOString(),
            });
            summary.fulfillmentsConfirmed++;
            store.appendLog({
              level: 'info',
              kind: 'fulfillment',
              message: `ReAI shipment #${row.reaiShipmentId} captured & booked for order ${row.ongoingOrderNumber}.`,
            });
            if (allDone) continue;
          } else if (reaiShip?.status === 'failed') {
            store.upsertOrderSync({
              ...row,
              state: 'ERROR',
              lastError: `ReAI payment capture failed: ${String(reaiShip.error ?? 'Unknown error')}`,
              updatedAt: new Date().toISOString(),
            });
            summary.errors.push(`Order ${row.ongoingOrderNumber}: payment capture failed`);
            continue;
          } else {
            // Still capture_pending; check again on next alarm tick.
            continue;
          }
        }

        const ongoingOrderId = /** @type {number} */ (row.ongoingOrderId);
        const ogOrder =
          batchResult.byOrderId.get(ongoingOrderId) ??
          batchResult.byOrderNumber.get(row.ongoingOrderNumber) ??
          await ongoingRequest(`${api.baseUrl}/orders/${ongoingOrderId}`, api.headers, fetchImpl);
        const statusNum = Number(ogOrder?.orderInfo?.orderStatus?.number ?? 0);
        const statusText = String(ogOrder?.orderInfo?.orderStatus?.text ?? row.ongoingStatusText ?? '');
        const parentTracking = extractOngoingTracking(ogOrder);
        let trackingNumbers = [...parentTracking.trackingNumbers];
        let trackingUrl = parentTracking.trackingUrl;
        let carrierCode = inferCarrierCode(ogOrder, row.carrierCode);
        const ogLines = Array.isArray(ogOrder?.orderLines) ? ogOrder.orderLines : [];

        if (statusNum >= 1000) {
          store.upsertOrderSync({
            ...row,
            state: 'CANCELLED',
            ongoingStatusNumber: statusNum,
            ongoingStatusText: statusText || 'Deleted',
            trackingNumbers,
            trackingUrl,
            lastError: null,
            updatedAt: new Date().toISOString(),
          });
          summary.ordersUpdated++;
          continue;
        }

        // If cancelled in ReAI before the warehouse picked it (status < 400), cancel it in Ongoing too.
        // Skip the ReAI lookup when Step 2 just confirmed the order is still open in ReAI's shipping queue.
        if (statusNum > 0 && statusNum < 400 && row.fulfillmentSeq === 0 && !openReaiShippingOrderIds?.has(row.reaiOrderId)) {
          const reaiOrder = await reai.reaiGet(`/api/orders/${row.reaiOrderId}`).catch(() => null);
          if (String(reaiOrder?.lifecycle ?? '').toUpperCase() === 'CANCELLED') {
            await ongoingRequest(`${api.baseUrl}/orders/${ongoingOrderId}`, api.headers, fetchImpl, { method: 'DELETE' });
            store.upsertOrderSync({
              ...row,
              state: 'CANCELLED',
              ongoingStatusNumber: 1000,
              ongoingStatusText: 'Cancelled from ReAI',
              lastError: null,
              updatedAt: new Date().toISOString(),
            });
            summary.ordersUpdated++;
            store.appendLog({
              level: 'info',
              kind: 'cancel',
              message: `Cancelled Ongoing #${ongoingOrderId} (${row.ongoingOrderNumber}) after ReAI order cancellation.`,
            });
            continue;
          }
        }

        if (statusNum === 150) {
          store.upsertOrderSync({
            ...row,
            state: 'ERROR',
            ongoingStatusNumber: statusNum,
            ongoingStatusText: statusText || 'Error',
            lastError: `Ongoing marked order #${ongoingOrderId} in Error status (150).`,
            updatedAt: new Date().toISOString(),
          });
          summary.ordersUpdated++;
          continue;
        }

        if (statusNum >= 800 && statusNum < 1000) {
          store.upsertOrderSync({
            ...row,
            state: 'RETURNED',
            ongoingStatusNumber: statusNum,
            ongoingStatusText: statusText || 'Returned',
            trackingNumbers,
            trackingUrl,
            lastError: null,
            updatedAt: new Date().toISOString(),
          });
          summary.ordersUpdated++;
          continue;
        }

        // Shipped or partially shipped (440 Dellevert, 450 Sendt, 500 Hentet)
        const isShippedStatus = statusNum >= 440 && statusNum < 800;
        if (isShippedStatus) {
          /** @type {any[]} */
          const allShippedLines = [...ogLines];
          /** @type {number[]} */
          const shippedOrderIdsToReport = [ongoingOrderId];

          let newLines = computeNewlyShippableOrderLines(row.lineSpecs, row.fulfilledByOrderLine, allShippedLines);
          const projectedFulfilled = { ...row.fulfilledByOrderLine };
          for (const l of newLines) {
            projectedFulfilled[String(l.orderLineId)] = (projectedFulfilled[String(l.orderLineId)] ?? 0) + l.quantity;
          }

          // When Ongoing partially ships an order, it spawns child backorders linked via `backOrderForOrderId`.
          // Follow the backorder chain whenever lines remain unfulfilled so restordre parcels sync automatically.
          let shipmentTrackingNumber = trackingNumbers[0] ?? null;
          let shipmentTrackingUrl = trackingUrl;
          if (!isOrderFullyFulfilled(row.lineSpecs, projectedFulfilled)) {
            const backorders = await fetchOngoingBackorderChain(api.baseUrl, api.goodsOwnerId, ongoingOrderId, api.headers, fetchImpl);
            const shippedBackorders = backorders.filter((bo) => {
              const s = Number(bo?.orderInfo?.orderStatus?.number ?? 0);
              return s >= 440 && s < 800;
            });
            for (const bo of shippedBackorders) {
              const boId = parsePositiveInt(bo?.orderInfo?.orderId);
              if (boId) shippedOrderIdsToReport.push(boId);
              if (Array.isArray(bo?.orderLines)) allShippedLines.push(...bo.orderLines);
              const boTrack = extractOngoingTracking(bo);
              for (const n of boTrack.trackingNumbers) {
                if (!trackingNumbers.includes(n)) trackingNumbers.push(n);
              }
              if (boTrack.trackingNumbers[0]) shipmentTrackingNumber = boTrack.trackingNumbers[0];
              if (boTrack.trackingUrl) {
                shipmentTrackingUrl = boTrack.trackingUrl;
                trackingUrl = boTrack.trackingUrl;
              }
              if (bo?.transporter) carrierCode = inferCarrierCode(bo, carrierCode);
            }
            if (shippedBackorders.length > 0) {
              newLines = computeNewlyShippableOrderLines(row.lineSpecs, row.fulfilledByOrderLine, allShippedLines);
            }
          }

          // Manual sandbox status-bump fallback ONLY when Ongoing has 0 picked items across all lines AND nothing was shipped yet.
          // Never trigger on a partially picked order (otherwise unshipped backorder lines would be marked shipped prematurely!).
          const totalPicked = allShippedLines.reduce((sum, l) => sum + Math.max(0, Number(l?.pickedNumberOfItems ?? 0) || 0), 0);
          if (newLines.length === 0 && statusNum >= 450 && row.fulfillmentSeq === 0 && totalPicked === 0) {
            newLines = remainingUnfulfilledOrderLines(row.lineSpecs, row.fulfilledByOrderLine);
          }

          if (newLines.length > 0) {
            const nextSeq = row.fulfillmentSeq + 1;
            const requestId = await deterministicUuid(['ongoing-fulfill-v1', cfg.tenantId, row.reaiOrderId, ongoingOrderId, nextSeq]);
            const providerShipmentId = nextSeq === 1
              ? `ongoing-${cfg.goodsOwnerId}-${ongoingOrderId}`
              : `ongoing-${cfg.goodsOwnerId}-${ongoingOrderId}-${nextSeq}`;

            const reaiShip = await reai.reaiPost(`/api/orders/${row.reaiOrderId}/external-fulfillments`, {
              requestId,
              carrierCode,
              providerShipmentId,
              ...(shipmentTrackingNumber ? { trackingNumber: shipmentTrackingNumber } : {}),
              ...(shipmentTrackingUrl ? { trackingUrl: shipmentTrackingUrl } : {}),
              lines: newLines,
              notifyCustomer: true,
            });

            const updatedFulfilled = { ...row.fulfilledByOrderLine };
            for (const l of newLines) {
              updatedFulfilled[String(l.orderLineId)] = (updatedFulfilled[String(l.orderLineId)] ?? 0) + l.quantity;
            }
            const allDone = isOrderFullyFulfilled(row.lineSpecs, updatedFulfilled);
            const shipStatus = String(reaiShip?.status ?? '');
            const nextState = shipStatus === 'capture_pending'
              ? 'CAPTURE_PENDING'
              : (allDone ? 'FULFILLED_IN_REAI' : 'PARTIALLY_SHIPPED');

            const mergedTracking = [...new Set([...row.trackingNumbers, ...trackingNumbers])];
            store.upsertOrderSync({
              ...row,
              state: nextState,
              ongoingStatusNumber: statusNum,
              ongoingStatusText: statusText,
              carrierCode,
              trackingNumbers: mergedTracking,
              trackingUrl: shipmentTrackingUrl ?? row.trackingUrl,
              reaiShipmentId: parsePositiveInt(reaiShip?.id) ?? row.reaiShipmentId,
              fulfillmentSeq: nextSeq,
              fulfilledByOrderLine: updatedFulfilled,
              lastError: null,
              updatedAt: new Date().toISOString(),
            });
            summary.fulfillmentsSent++;
            if (shipStatus === 'booked') summary.fulfillmentsConfirmed++;

            // Acknowledge reported picked quantities back to Ongoing for parent + any shipped backorders (best-effort)
            for (const repId of shippedOrderIdsToReport) {
              await ongoingRequest(
                `${api.baseUrl}/orders/${repId}/setReportedNumberOfItemsToPickedNumberOfItems`,
                api.headers,
                fetchImpl,
                { method: 'PATCH' },
              ).catch(() => null);
            }

            store.appendLog({
              level: 'info',
              kind: 'fulfillment',
              message: `Recorded ReAI external fulfillment #${reaiShip?.id ?? '?'} (${shipStatus}) for ${row.ongoingOrderNumber}` +
                (shipmentTrackingNumber ? ` · tracking ${shipmentTrackingNumber}` : ''),
            });
            continue;
          }
        }

        const nextState = statusNum >= 310 && statusNum < 440 ? 'PICKING' : (row.state === 'ERROR' ? 'SENT' : row.state);
        if (nextState !== row.state || statusNum !== row.ongoingStatusNumber || statusText !== row.ongoingStatusText || trackingNumbers.length !== row.trackingNumbers.length) {
          store.upsertOrderSync({
            ...row,
            state: nextState,
            ongoingStatusNumber: statusNum,
            ongoingStatusText: statusText,
            carrierCode,
            trackingNumbers: [...new Set([...row.trackingNumbers, ...trackingNumbers])],
            trackingUrl: trackingUrl ?? row.trackingUrl,
            lastError: null,
            updatedAt: new Date().toISOString(),
          });
          summary.ordersUpdated++;
        }
      } catch (err) {
        const msg = `Poll Ongoing #${row.ongoingOrderId} (${row.ongoingOrderNumber}): ${err instanceof Error ? err.message : String(err)}`;
        summary.errors.push(msg);
        store.upsertOrderSync({
          ...row,
          lastError: err instanceof Error ? err.message : String(err),
          updatedAt: new Date().toISOString(),
        });
        store.appendLog({ level: 'error', kind: 'fulfillment', message: msg });
      }
    }
  }

  // 4. Optional Stock Sync (Ongoing warehouse available-for-sale stock -> ReAI warehouse inventory adjust)
  if (cfg.syncInventory && cfg.reaiWarehouseId && allow('inventory')) {
    try {
      const [ogStockBySku, reaiInv] = await Promise.all([
        cfg.ongoingWarehouseId && cfg.ongoingWarehouseId > 0
          ? fetchOngoingInventoryPerWarehouse(api.baseUrl, api.goodsOwnerId, cfg.ongoingWarehouseId, api.headers, fetchImpl)
          : fetchAllOngoingArticles(api.baseUrl, api.goodsOwnerId, api.headers, fetchImpl).then((articles) => {
              /** @type {Map<string, number>} */
              const m = new Map();
              for (const a of articles) {
                const sku = String(a?.articleNumber ?? '').trim().toLowerCase();
                if (!sku || a?.isActive === false) continue;
                const stock = resolveNonNegativeStock(a?.inventoryInfo);
                if (stock !== null) m.set(sku, stock);
              }
              return m;
            }),
        reai.reaiGet('/api/warehouses/inventory', { warehouseId: String(cfg.reaiWarehouseId) }),
      ]);
      // Avoid adjusting SKUs that have open in-flight orders currently picking/unsent
      const inflightSkus = new Set();
      const activeForStock = store.listActiveOrderSyncs ? store.listActiveOrderSyncs() : store.listOrderSyncs();
      for (const o of activeForStock) {
        if (o.state === 'FULFILLED_IN_REAI' || o.state === 'CANCELLED' || o.state === 'RETURNED') continue;
        for (const l of o.lineSpecs) inflightSkus.add(l.sku.toLowerCase());
      }
      /** @type {Map<string, { sku: string, productId: number, variantId: number, qtyOnHand: number }>} */
      const reaiBySku = new Map();
      for (const r of Array.isArray(reaiInv?.rows) ? reaiInv.rows : []) {
        const sku = String(r?.sku ?? '').trim();
        const key = sku.toLowerCase();
        if (key && r?.variantId && r?.productId) {
          reaiBySku.set(key, { sku, productId: Number(r.productId), variantId: Number(r.variantId), qtyOnHand: Number(r.quantityOnHand ?? 0) });
        }
      }
      for (const [skuKey, ogStock] of ogStockBySku.entries()) {
        if (inflightSkus.has(skuKey)) continue;
        const reaiRow = reaiBySku.get(skuKey);
        if (!reaiRow) continue;
        const delta = ogStock - Math.round(reaiRow.qtyOnHand);
        if (delta === 0) continue;

        const existingArt = store.getArticle(reaiRow.sku);
        const requestId = await deterministicUuid([
          'ongoing-stock-v1', cfg.tenantId, cfg.reaiWarehouseId, reaiRow.variantId, Math.round(reaiRow.qtyOnHand), ogStock,
        ]);
        await reai.reaiPost('/api/warehouses/inventory/adjust', {
          requestId,
          productId: reaiRow.productId,
          variantId: reaiRow.variantId,
          warehouseId: cfg.reaiWarehouseId,
          quantityChange: delta,
        });
        if (existingArt) {
          store.upsertArticle({ ...existingArt, lastStockSynced: ogStock, updatedAt: new Date().toISOString() });
        }
        summary.inventoryAdjusted++;
      }
    } catch (err) {
      const msg = `Inventory sync failed: ${err instanceof Error ? err.message : String(err)}`;
      summary.errors.push(msg);
      store.appendLog({ level: 'error', kind: 'inventory', message: msg });
    }
  }

  return summary;
}

/**
 * @param {TrackedLineSpec[]} lineSpecs
 * @param {Record<string, number>} fulfilledByOrderLine
 */
function remainingUnfulfilledOrderLines(lineSpecs, fulfilledByOrderLine) {
  /** @type {Map<number, number>} */
  const ordered = new Map();
  for (const s of lineSpecs) {
    if (!ordered.has(s.orderLineId)) ordered.set(s.orderLineId, Math.floor(s.lineOrderedQty));
  }
  /** @type {Array<{ orderLineId: number, quantity: number }>} */
  const out = [];
  for (const [orderLineId, total] of ordered.entries()) {
    const done = Number(fulfilledByOrderLine[String(orderLineId)] ?? 0);
    if (total - done > 0) out.push({ orderLineId, quantity: total - done });
  }
  return out;
}

/**
 * @param {TrackedLineSpec[]} lineSpecs
 * @param {Record<string, number>} fulfilledByOrderLine
 */
function isOrderFullyFulfilled(lineSpecs, fulfilledByOrderLine) {
  return remainingUnfulfilledOrderLines(lineSpecs, fulfilledByOrderLine).length === 0;
}
