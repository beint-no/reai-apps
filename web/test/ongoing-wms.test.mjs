import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, resolveBaseUrl } from '../worker/apps/ongoing-wms/connection.js';
import { deterministicUuid, sealSecret, unsealSecret } from '../worker/apps/ongoing-wms/crypto.js';
import {
  buildOngoingOrderPayload,
  computeNewlyShippableOrderLines,
  extractPhysicalStockVariants,
  runFullSync,
} from '../worker/apps/ongoing-wms/sync-engine.js';

function makeMemoryStore() {
  const articles = new Map();
  const orders = new Map();
  const logs = [];
  return {
    articles,
    orders,
    logs,
    getArticle: (sku) => articles.get(sku) ?? null,
    upsertArticle: (row) => articles.set(row.sku, row),
    listOrderSyncs: () => [...orders.values()],
    getOrderSync: (id) => orders.get(id) ?? null,
    upsertOrderSync: (row) => orders.set(row.reaiOrderId, row),
    appendLog: (entry) => logs.push(entry),
  };
}

test('AES-256-GCM credential sealing round-trips and fails on wrong scope/secret', async () => {
  const sealed = await sealSecret('test-master-secret-32-bytes-long!!', 'tenant:3029', 'super-secret-pass');
  assert.notEqual(sealed, 'super-secret-pass');
  const plain = await unsealSecret('test-master-secret-32-bytes-long!!', 'tenant:3029', sealed);
  assert.equal(plain, 'super-secret-pass');
  await assert.rejects(() => unsealSecret('test-master-secret-32-bytes-long!!', 'tenant:9999', sealed));
  await assert.rejects(() => unsealSecret('different-secret', 'tenant:3029', sealed));
});

test('resolveBaseUrl supports Ongoing warehouse and QuickShip custom HTTPS base URL while blocking SSRF', async () => {
  assert.equal(resolveBaseUrl({ warehouse: 'Quickship', goodsOwnerId: 156, authType: 'basic', password: 'x' }).baseUrl,
    'https://api.ongoingsystems.se/Quickship/api/v1');
  assert.equal(resolveBaseUrl({ apiBaseUrl: 'https://api.quickship.no/api/v1/', goodsOwnerId: 156, authType: 'bearer', password: 'jwt' }).baseUrl,
    'https://api.quickship.no/api/v1');
  assert.throws(() => resolveBaseUrl({ apiBaseUrl: 'http://127.0.0.1/api/v1', goodsOwnerId: 156, authType: 'bearer', password: 'jwt' }));
  const conn = await connect({ apiBaseUrl: 'https://api.quickship.no/api/v1', goodsOwnerId: 156, authType: 'bearer', password: 'jwt-token' });
  assert.equal(conn.headers.authorization, 'Bearer jwt-token');
});

test('extractPhysicalStockVariants skips archived, non-stock, and virtual bundles', () => {
  const variants = extractPhysicalStockVariants([
    {
      title: 'Oliven Premiér 500ml',
      stockItem: true,
      archived: false,
      variants: [{ id: 10, sku: 'MS-0227-202-500', barcode: '7090072900004', weightGrams: 800, sellingPrice: 239.13, costPrice: 100, bundleItems: [] }],
    },
    {
      title: 'DUO Bundle',
      stockItem: true,
      archived: false,
      variants: [{ id: 11, sku: '48800998523035', bundleItems: [{ variantId: 10, quantity: 1 }] }],
    },
    {
      title: 'Frakt',
      stockItem: false,
      archived: false,
      variants: [{ id: 12, sku: 'FRAKT', bundleItems: [] }],
    },
  ]);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].sku, 'MS-0227-202-500');
  assert.equal(variants[0].weightKg, 0.8);
});

test('computeNewlyShippableOrderLines handles bundles and partial shipments accurately', () => {
  const specs = [
    // Bundle line 500: 2x DUO (each DUO has 1x bottle A + 1x bottle B)
    { orderLineId: 500, variantId: 10, sku: 'SKU-A', orderedQty: 2, lineOrderedQty: 2, bundleMultiplier: 1 },
    { orderLineId: 500, variantId: 11, sku: 'SKU-B', orderedQty: 2, lineOrderedQty: 2, bundleMultiplier: 1 },
    // Regular line 501: 3x Totebag
    { orderLineId: 501, variantId: 12, sku: 'SKU-BAG', orderedQty: 3, lineOrderedQty: 3, bundleMultiplier: 1 },
  ];
  // Partial pick: 1 complete DUO (1A + 2B -> only 1 complete bundle!) + 2 bags
  const first = computeNewlyShippableOrderLines(specs, {}, [
    { rowNumber: '500-10', pickedNumberOfItems: 1 },
    { rowNumber: '500-11', pickedNumberOfItems: 2 },
    { rowNumber: '501-12', pickedNumberOfItems: 2 },
  ]);
  assert.deepEqual(first, [
    { orderLineId: 500, quantity: 1 },
    { orderLineId: 501, quantity: 2 },
  ]);
  // Second parcel finishes the remaining 1 DUO + 1 bag
  const second = computeNewlyShippableOrderLines(specs, { '500': 1, '501': 2 }, [
    { rowNumber: '500-10', pickedNumberOfItems: 2 },
    { rowNumber: '500-11', pickedNumberOfItems: 2 },
    { rowNumber: '501-12', pickedNumberOfItems: 3 },
  ]);
  assert.deepEqual(second, [
    { orderLineId: 500, quantity: 1 },
    { orderLineId: 501, quantity: 1 },
  ]);
});

test('runFullSync end-to-end: articles -> bundle order with Bring pickup -> capture_pending -> booked -> stock sync', async () => {
  const store = makeMemoryStore();
  const ongoingArticles = new Map();
  const ongoingOrders = new Map();
  let nextArticleId = 1000;
  let nextOngoingOrderId = 5000;
  let reportedCalled = 0;

  // Simulated ReAI state
  let reaiShipmentStatus = 'capture_pending';
  const externalFulfillmentCalls = [];
  const inventoryAdjustCalls = [];

  const reai = {
    async reaiAll(path) {
      if (path === '/api/products') {
        return [
          {
            title: 'Premiér 500ml', stockItem: true, archived: false,
            variants: [{ id: 10, sku: 'MS-0227-202-500', barcode: '7090072900004', weightGrams: 800, sellingPrice: 239.13, bundleItems: [] }],
          },
          {
            title: 'Golden 500ml', stockItem: true, archived: false,
            variants: [{ id: 11, sku: 'MS-2741-202-500', barcode: '7090072900028', weightGrams: 850, sellingPrice: 338.26, bundleItems: [] }],
          },
        ];
      }
      if (path === '/api/app-commerce/orders') {
        return [{ id: 42, number: '2026-100' }];
      }
      return [];
    },
    async reaiGet(path) {
      if (path === '/api/app-commerce/orders/42') {
        return {
          order: { id: 42, number: '2026-100', date: '2026-12-02', delivery: 'shipping' },
          email: 'post+test@aiak.no',
          phone: '+4790000000',
          lines: [
            { orderLineId: 500, variantId: 10, sku: 'MS-0227-202-500', quantity: 1, bundleTitle: 'DUO 2x500ml' },
            { orderLineId: 500, variantId: 11, sku: 'MS-2741-202-500', quantity: 1, bundleTitle: 'DUO 2x500ml' },
          ],
        };
      }
      if (path === '/api/orders/42') {
        return {
          id: 42, number: '2026-100', date: '2026-12-02', customerId: 77, customerName: 'Ola Nordmann',
          deliveryAddress: { name: 'Ola Nordmann', addressLine1: 'Storgata 1', postalCode: '0155', city: 'Oslo', countryCode: 'NO' },
          lines: [{ id: 500, quantity: 1 }],
        };
      }
      if (path === '/api/shipments') return { items: [{ id: 901, status: 'prepared' }] };
      if (path === '/api/shipments/901') {
        return {
          id: 901, status: reaiShipmentStatus, carrierCode: 'BRING', deliveryMethod: 'pickup_point',
          pickupProviderId: '121134',
          recipient: { name: 'Ola Nordmann', email: 'post+test@aiak.no', phone: '+4790000000', addressPart1: 'Storgata 1', postalCode: '0155', city: 'Oslo', countryCode: 'NO' },
        };
      }
      if (path === '/api/warehouses/inventory') {
        return { rows: [{ productId: 100, variantId: 10, sku: 'MS-0227-202-500', quantityOnHand: 50 }, { productId: 101, variantId: 11, sku: 'MS-2741-202-500', quantityOnHand: 30 }] };
      }
      throw new Error(`Unexpected GET ${path}`);
    },
    async reaiPost(path, body) {
      if (path === '/api/orders/42/external-fulfillments') {
        externalFulfillmentCalls.push(body);
        return { id: 901, status: reaiShipmentStatus };
      }
      if (path === '/api/warehouses/inventory/adjust') {
        inventoryAdjustCalls.push(body);
        return { id: 1 };
      }
      throw new Error(`Unexpected POST ${path}`);
    },
  };

  /** @type {import('../worker/lib/api-http.js').FetchLike} */
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;

    if (u.pathname.endsWith('/articles') && method === 'PUT') {
      const existing = ongoingArticles.get(body.articleNumber);
      const id = existing?.articleSystemId ?? ++nextArticleId;
      ongoingArticles.set(body.articleNumber, { ...body, articleSystemId: id, inventoryInfo: { sellableNumberOfItems: body.articleNumber === 'MS-0227-202-500' ? 48 : 30 } });
      return new Response(JSON.stringify({ articleSystemId: id }), { status: 200 });
    }
    if (u.pathname.endsWith('/articles') && method === 'GET') {
      return new Response(JSON.stringify([...ongoingArticles.values()]), { status: 200 });
    }
    if (u.pathname.endsWith('/orders') && method === 'GET') {
      const orderNum = u.searchParams.get('orderNumber');
      const found = [...ongoingOrders.values()].filter((o) => o.orderInfo.orderNumber === orderNum);
      return new Response(JSON.stringify(found), { status: 200 });
    }
    if (u.pathname.endsWith('/orders') && method === 'PUT') {
      const id = ++nextOngoingOrderId;
      const saved = {
        goodsOwner: { id: body.goodsOwnerId },
        orderInfo: { orderId: id, orderNumber: body.orderNumber, goodsOwnerOrderId: body.goodsOwnerOrderId, servicePointCode: body.servicePointCode, orderStatus: { number: 300, text: 'Til validering' } },
        consignee: body.consignee,
        orderLines: body.orderLines.map((l) => ({ rowNumber: l.rowNumber, article: { articleNumber: l.articleNumber }, orderedNumberOfItems: l.numberOfItems, pickedNumberOfItems: 0 })),
        tracking: [],
      };
      ongoingOrders.set(id, saved);
      return new Response(JSON.stringify({ orderId: id }), { status: 201 });
    }
    const orderMatch = u.pathname.match(/\/orders\/(\d+)$/);
    if (orderMatch && method === 'GET') {
      return new Response(JSON.stringify(ongoingOrders.get(Number(orderMatch[1]))), { status: 200 });
    }
    if (u.pathname.endsWith('/setReportedNumberOfItemsToPickedNumberOfItems') && method === 'PATCH') {
      reportedCalled++;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const cfg = {
    tenantId: 3029, warehouse: 'Quickship', apiBaseUrl: '', goodsOwnerId: 156, authType: 'basic',
    username: 'API post@aiak.no', password: 'pw', reaiToken: 'tok', ongoingWarehouseId: 6,
    reaiWarehouseId: 1, orderPrefix: 'REAI-', transporterCode: 'BRING', transporterServiceCode: '5800',
    syncArticles: true, syncOrders: true, syncFulfillments: true, syncInventory: true,
  };

  // Tick 1: pushes 2 articles + 1 bundle order with Bring pickup point 121134
  const run1 = await runFullSync(cfg, reai, store, { fetchImpl });
  assert.equal(run1.articlesPushed, 2);
  assert.equal(run1.ordersPushed, 1);
  assert.equal(run1.errors.length, 0);
  const pushed = ongoingOrders.get(5001);
  assert.equal(pushed.orderInfo.servicePointCode, '121134');
  assert.equal(pushed.orderLines.length, 2);
  // Inventory skipped while order is in flight
  assert.equal(inventoryAdjustCalls.length, 0);

  // Tick 2: idempotent — pushes 0 articles, 0 duplicate orders
  const run2 = await runFullSync(cfg, reai, store, { fetchImpl });
  assert.equal(run2.articlesPushed, 0);
  assert.equal(run2.ordersPushed, 0);

  // QuickShip packs & ships the order with Bring waybill -> status 450 Sendt
  pushed.orderInfo.orderStatus = { number: 450, text: 'Sendt' };
  pushed.orderLines[0].pickedNumberOfItems = 1;
  pushed.orderLines[1].pickedNumberOfItems = 1;
  pushed.tracking = [{ waybill: '70722152999999999', trackingUrl: 'https://sporing.bring.no/sporing/70722152999999999' }];

  // Tick 3: detects Sendt -> posts external fulfillment -> ReAI returns capture_pending (202)
  const run3 = await runFullSync(cfg, reai, store, { fetchImpl });
  assert.equal(run3.fulfillmentsSent, 1);
  assert.equal(externalFulfillmentCalls.length, 1);
  assert.equal(externalFulfillmentCalls[0].carrierCode, 'BRING');
  assert.equal(externalFulfillmentCalls[0].trackingNumber, '70722152999999999');
  assert.deepEqual(externalFulfillmentCalls[0].lines, [{ orderLineId: 500, quantity: 1 }]);
  assert.equal(store.getOrderSync(42).state, 'CAPTURE_PENDING');
  assert.equal(reportedCalled, 1);

  // Adyen webhook captures payment -> ReAI marks shipment booked
  reaiShipmentStatus = 'booked';

  // Tick 4: polls ReAI shipment -> sees booked -> marks FULFILLED_IN_REAI -> now stock sync adjusts SKU delta (-2)!
  const run4 = await runFullSync(cfg, reai, store, { fetchImpl });
  assert.equal(run4.fulfillmentsConfirmed, 1);
  assert.equal(store.getOrderSync(42).state, 'FULFILLED_IN_REAI');
  assert.equal(run4.inventoryAdjusted, 1);
  assert.equal(inventoryAdjustCalls.length, 1);
  assert.equal(inventoryAdjustCalls[0].quantityChange, -2);
  assert.equal(inventoryAdjustCalls[0].productId, 100);

  // Verify deterministic UUID format
  const uuid = await deterministicUuid(['a', 1]);
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // Verify buildOngoingOrderPayload populates consignee.advanced, prices, weight, marketPlace, and parcelLocker addon
  const built = buildOngoingOrderPayload(cfg, {
    picking: {
      order: { id: 99, number: '2026-99', date: '2026-12-02', delivery: 'shipping' },
      email: 'post+test@aiak.no',
      phone: '+4790000099',
      lines: [{ orderLineId: 700, variantId: 10, sku: 'MS-0227-202-500', quantity: 2 }],
    },
    order: {
      id: 99, number: '2026-99', date: '2026-12-02', currencyCode: 'NOK', customerId: 88,
      amounts: { total: 550 },
      deliveryAddress: { recipientName: 'Test Mottaker', addressPart1: 'Storgata 5', postalCode: '0155', city: 'Oslo', countryCode: 'NO', email: 'post+test@aiak.no', mobile: '+4790000099' },
      lines: [{ id: 700, quantity: 2, unitPrice: 239.13, amounts: { total: 550, vat: 71.74 }, discount: 0 }],
    },
    shipment: { deliveryMethod: 'parcel_locker', pickupProviderId: 'PB-123', carrierCode: 'BRING' },
    weightKgBySku: new Map([['ms-0227-202-500', 0.8]]),
  });
  assert.equal(built.payload.consignee.advanced.emailNotification.value, 'post+test@aiak.no');
  assert.equal(built.payload.consignee.advanced.smsNotification.value, '+4790000099');
  assert.equal(built.payload.marketPlace.marketPlace, 'ReAI');
  assert.equal(built.payload.languageCode, 'NO');
  assert.equal(built.payload.customerPrice, 550);
  assert.equal(built.payload.transporterAddons.parcelLocker, true);
  assert.equal(built.payload.orderLines[0].weight, 1.6);
  assert.equal(built.payload.orderLines[0].prices.currencyCode, 'NOK');
});

test('runFullSync cancels unpicked Ongoing order when ReAI order is cancelled', async () => {
  const store = makeMemoryStore();
  store.upsertOrderSync({
    reaiOrderId: 55, reaiOrderNumber: '2026-55', ongoingOrderNumber: 'REAI-2026-55', ongoingOrderId: 7777,
    state: 'SENT', ongoingStatusNumber: 300, ongoingStatusText: 'Til validering', carrierCode: 'BRING',
    trackingNumbers: [], trackingUrl: null, reaiShipmentId: null, fulfillmentSeq: 0,
    lineSpecs: [{ orderLineId: 1, variantId: 10, sku: 'SKU-1', orderedQty: 1, lineOrderedQty: 1, bundleMultiplier: 1 }],
    fulfilledByOrderLine: {}, lastError: null, updatedAt: new Date().toISOString(),
  });
  let deletedId = null;
  const reai = {
    async reaiAll() { return []; },
    async reaiGet(path) {
      if (path === '/api/orders/55') return { id: 55, lifecycle: 'CANCELLED' };
      throw new Error(`Unexpected GET ${path}`);
    },
    async reaiPost() { throw new Error('Unexpected POST'); },
  };
  /** @type {import('../worker/lib/api-http.js').FetchLike} */
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const m = (init.method ?? 'GET').toUpperCase();
    if (u.pathname.endsWith('/orders/7777') && m === 'GET') {
      return new Response(JSON.stringify({ orderInfo: { orderId: 7777, orderStatus: { number: 300, text: 'Til validering' } }, orderLines: [] }), { status: 200 });
    }
    if (u.pathname.endsWith('/orders/7777') && m === 'DELETE') {
      deletedId = 7777;
      return new Response(JSON.stringify({ orderId: 7777, message: 'Order cancelled.' }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  const cfg = {
    tenantId: 3029, warehouse: 'Quickship', apiBaseUrl: '', goodsOwnerId: 156, authType: 'basic',
    username: 'API post@aiak.no', password: 'pw', reaiToken: 'tok', ongoingWarehouseId: 6,
    reaiWarehouseId: null, orderPrefix: 'REAI-', transporterCode: '', transporterServiceCode: '',
    syncArticles: false, syncOrders: false, syncFulfillments: true, syncInventory: false,
  };
  const sum = await runFullSync(cfg, reai, store, { fetchImpl });
  assert.equal(deletedId, 7777);
  assert.equal(sum.ordersUpdated, 1);
  assert.equal(store.getOrderSync(55).state, 'CANCELLED');
});
