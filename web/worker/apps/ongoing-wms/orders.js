// @ts-check
import { html } from '../../lib/html.js';
import { HttpError } from '../../lib/http.js';

/** @typedef {{order: {id: number, date: string, delivery: string}, lines: {orderLineId: number, variantId: number, sku?: string | null, quantity: number}[]}} PickingOrder */
/** @typedef {{goodsOwner: {id: number}, orderInfo: {orderNumber: string, goodsOwnerOrderId: string, orderId: number, orderStatus?: {text?: string, number: number} | null}, orderLines?: {article?: {articleNumber?: string}, orderedNumberOfItems: number, pickedNumberOfItems: number}[] | null, tracking?: {waybill?: string | null}[] | null}} WarehouseOrder */

/** @param {PickingOrder} picking @param {number} orderId @param {number} goodsOwnerId @param {string} reference */
function orderPayload(picking, orderId, goodsOwnerId, reference) {
  if (picking?.order?.id !== orderId || picking.order.delivery !== 'shipping') throw new HttpError(400, 'Choose a shipping order from the ReAI picking queue.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(picking.order.date)) throw new HttpError(400, 'The order needs a valid order date.');
  if (!Array.isArray(picking.lines) || !picking.lines.length) throw new HttpError(400, 'This order has no remaining pick lines.');
  const rows = new Set();
  const orderLines = picking.lines.map(({orderLineId, variantId, sku, quantity}) => {
    if (typeof sku !== 'string' || !sku.trim() || !Number.isFinite(quantity) || quantity <= 0) throw new HttpError(400, 'Every pick line needs a SKU and a positive quantity.');
    const rowNumber = `${orderLineId}-${variantId}`;
    if (![orderLineId, variantId].every(id => Number.isSafeInteger(id) && id > 0) || rows.has(rowNumber)) throw new HttpError(400, 'Each pick line needs a distinct order line and variant.');
    rows.add(rowNumber);
    return {rowNumber, articleNumber: sku.trim(), numberOfItems: quantity, shouldBePicked: true};
  });
  return {
    goodsOwnerId, orderNumber: reference, goodsOwnerOrderId: reference,
    deliveryDate: picking.order.date + 'T00:00:00Z',
    consignee: {name: 'ReAI warehouse demo', address1: 'Demoveien 1', postCode: '0001', city: 'Oslo', countryCode: 'NO'},
    orderLines,
  };
}

/**
 * @param {number} tenantId @param {number} orderId @param {number} goodsOwnerId
 * @param {() => Promise<PickingOrder>} loadPickingOrder
 * @param {(query: string, body?: ReturnType<typeof orderPayload>) => Promise<any>} requestOrders
 */
export async function syncOrder(tenantId, orderId, goodsOwnerId, loadPickingOrder, requestOrders) {
  const reference = `REAI-POC-${tenantId}-${orderId}`;
  const query = '?' + new URLSearchParams({ goodsOwnerId: String(goodsOwnerId), orderNumber: reference });
  /** @returns {Promise<WarehouseOrder | undefined>} */
  async function lookup() {
    const orders = await requestOrders(query);
    if (Array.isArray(orders) && !orders.length) return undefined;
    const order = Array.isArray(orders) && orders.length === 1 ? orders[0] : null;
    if (order?.goodsOwner?.id !== goodsOwnerId || order?.orderInfo?.orderNumber !== reference ||
        order.orderInfo.goodsOwnerOrderId !== reference || !Number.isSafeInteger(order.orderInfo.orderId) || order.orderInfo.orderId <= 0) {
      throw new HttpError(409, 'Ongoing returned a different or ambiguous order for this reference. Check the goods owner and order in Ongoing.');
    }
    return order;
  }
  const existing = await lookup();
  if (existing) return { created: false, order: existing };
  const payload = orderPayload(await loadPickingOrder(), orderId, goodsOwnerId, reference);
  const receipt = await requestOrders('', payload);
  const order = await lookup();
  if (!order || order.orderInfo.orderId !== receipt?.orderId) throw new HttpError(502, 'Could not confirm the order after sending it. Run the sync again to check the warehouse.');
  return { created: true, order };
}

export async function sampleOrderSync() {
  /** @type {WarehouseOrder | undefined} */
  let saved;
  const loadPickingOrder = async () => ({
    order: {id: 101, date: '2026-12-01', delivery: 'shipping'},
    lines: [
      {orderLineId: 1, variantId: 10, sku: 'DEMO-OLIVE-500', quantity: 1},
      {orderLineId: 1, variantId: 11, sku: 'DEMO-LEMON-250', quantity: 1},
    ],
  });
  /** @type {Parameters<typeof syncOrder>[4]} */
  const warehouse = async (_query, payload) => {
    if (!payload) return saved ? [saved] : [];
    saved = {
      goodsOwner: {id: payload.goodsOwnerId},
      orderInfo: {orderId: 1001, orderNumber: payload.orderNumber, goodsOwnerOrderId: payload.goodsOwnerOrderId, orderStatus: {number: 300, text: 'Released'}},
      orderLines: payload.orderLines.map(line => ({article: {articleNumber: line.articleNumber}, orderedNumberOfItems: line.numberOfItems, pickedNumberOfItems: 0})),
    };
    return {orderId: saved.orderInfo.orderId};
  };
  const {order} = await syncOrder(1, 101, 42, loadPickingOrder, warehouse);
  order.orderInfo.orderStatus = {number: 320, text: 'Allocated'};
  if (order.orderLines?.[0]) order.orderLines[0].pickedNumberOfItems = 1;
  return syncOrder(1, 101, 42, loadPickingOrder, warehouse);
}

/** @param {Awaited<ReturnType<typeof syncOrder>>} result @param {boolean} sample */
export function orderResult({order, created}, sample) {
  const info = order.orderInfo;
  const waybills = (order.tracking ?? []).map(item => item.waybill).filter(Boolean);
  return html`<section><h3>${sample ? 'Simulated order and status update' : created ? 'Order created in the demo warehouse' : 'Latest warehouse status'}</h3>
    ${sample ? html`<p>The first sync created the order. After the warehouse picked one bottle, the second sync retrieved the same order.</p>` : ''}
    <p><strong>${info.orderStatus?.text || info.orderStatus?.number || 'Status unavailable'}</strong> · ${info.orderNumber} · Warehouse order #${info.orderId}</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Article / SKU</th><th class="num">Ordered</th><th class="num">Picked</th></tr></thead>
    <tbody>${(order.orderLines ?? []).map(line => html`<tr><td>${line.article?.articleNumber ?? '—'}</td><td class="num">${line.orderedNumberOfItems}</td><td class="num">${line.pickedNumberOfItems}</td></tr>`)}</tbody></table></div>
    ${waybills.length ? html`<p>Waybill: ${waybills.join(', ')}</p>` : ''}</section>`;
}
