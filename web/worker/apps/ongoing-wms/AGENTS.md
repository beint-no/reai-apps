# Ongoing WMS / QuickShip 3PL Sync

Route `/app/ongoing-wms/`. Docs pages: `web/content/{nb,en}/web-apps/ongoing-wms/index.md`.

Continuous server-side integration between ReAI and Ongoing WMS (or Ongoing-compatible 3PL APIs such as QuickShip's production API at `https://api.quickship.no/api/v1/`). Runs inside a per-tenant SQLite-backed Cloudflare Durable Object (`OngoingWmsSync`) using Durable Object Alarms.

## Vendor docs

- Goods Owner REST API reference: https://developer.ongoingwarehouse.com/REST/v1/index.html
- OpenAPI file: https://developer.ongoingwarehouse.com/REST/v1/openapi.json (UTF-8 BOM)
- QuickShip compatible API: https://api.quickship.no/index.html (mirrors Ongoing REST v1 with Bearer JWT)
- Authentication: https://developer.ongoingwarehouse.com/authentication
- Scopes: https://developer.ongoingwarehouse.com/goods-owner-scopes
- Pagination: https://developer.ongoingwarehouse.com/paginating-responses
- Rate limits: https://developer.ongoingwarehouse.com/rate-limits
- API user setup for the warehouse: https://docs.ongoingwarehouse.com/manuals/api-access

## API version & hosts

- Ongoing Goods Owner REST API v1 (`https://api.ongoingsystems.se/{warehouse}/api/v1/`), verified live against `https://api.ongoingsystems.se/Quickship/api/v1/` (`goodsOwnerId=156`, `Z_Oliven_Test`, warehouse `id=6` Enebakk).
- Custom HTTPS API base URL supported (validated via `assertPublicHttpsUrl`) for Ongoing-compatible 3PL proxies such as QuickShip production (`https://api.quickship.no/api/v1`).

## Auth & secret storage

- Supports **Basic** (`Authorization: Basic base64(username:password)` — note Ongoing API users are prefixed `API `, e.g. `API post@aiak.no`), **OAuth 2.0** (`POST https://login.ongoingwms.com/connect/token` with `client_credentials`), and **Bearer JWT** (QuickShip API).
- Credentials and the company-scoped ReAI access token (non-expiring until revoked in ReAI Profile) are encrypted at rest with AES-256-GCM (derived from the `SESSION_SECRET` Worker secret) inside the tenant's Durable Object SQLite database. Never stored in Worker env vars or exposed to browser code.

## Continuous 4-way sync (`OngoingWmsSync.alarm()`)

1. **Articles (ReAI → Ongoing):** Lists active physical stock variants from `GET /api/products?archived=false` (skipping virtual bundles where `bundleItems` is non-empty), hashes content, and upserts changed SKUs via `PUT /api/v1/articles` (articleNumber, articleName, barcode, weight in kg, customerPrice, purchasePrice).
2. **Orders (ReAI → Ongoing):** Reads `GET /api/app-commerce/orders?delivery=shipping`, fetches expanded physical pick lines (`GET /api/app-commerce/orders/{id}`), full delivery address (`GET /api/orders/{id}`), and checkout shipment pickup point (`GET /api/shipments?orderId={id}` + `GET /api/shipments/{shipmentId}` for `pickupProviderId` → `servicePointCode`). Ensures all component SKUs exist in Ongoing, checks `GET /api/v1/orders?goodsOwnerId=...&orderNumber=...` for idempotency, and sends `PUT /api/v1/orders` with real consignee, email/SMS notifications, Bring `servicePointCode`, optional transporter contract, and stable `rowNumber = "{orderLineId}-{variantId}"`.
3. **Fulfillments & Tracking (Ongoing → ReAI):** Polls tracked Ongoing orders (`GET /api/v1/orders/{orderId}`). When Ongoing reports `440 Dellevert`, `450 Sendt`, or `500 Hentet`, computes newly shippable whole ReAI order-line quantities (handling bundles accurately across component lines), extracts waybills & tracking URLs, and posts idempotently to ReAI `POST /api/orders/{id}/external-fulfillments`. Handles `202 capture_pending` polling via `GET /api/shipments/{id}` until `booked`, then acknowledges reported quantities via `PATCH /api/v1/orders/{orderId}/setReportedNumberOfItemsToPickedNumberOfItems`.
4. **Inventory (Ongoing → ReAI, optional):** Reads `inventoryInfo.sellableNumberOfItems` (`GET /api/v1/articles`) vs `GET /api/warehouses/inventory?warehouseId=...` and posts idempotent deltas to `POST /api/warehouses/inventory/adjust` for SKUs without open in-flight orders.

## Caveats

- Ongoing does not state whether `customerPrice` includes VAT; prices are passed through unchanged.
- Live-verified against QuickShip's Ongoing test goods owner (`Z_Oliven_Test`, `goodsOwnerId=156`) on 2026-12-02.
- QuickShip production (`api.quickship.no`) uses Bearer JWT over the same Ongoing REST v1 schema; select auth mode `bearer` and base URL `https://api.quickship.no/api/v1` when switching from test to production.

Last verified: 2026-12-02
