# Younium Invoices to ReAI

Route `/app/younium/`. Docs pages: `web/content/{nb,en}/web-apps/younium/index.md`.

Purpose: list posted Younium invoices and credit notes for a period and import each one into ReAI as a booked invoice
with the original number, lines, VAT, KID and PDF.

## Vendor docs

- Index: https://developer.younium.com/llms.txt
- Auth: https://developer.younium.com/get-started (personal token, `POST /auth/v2/token`)
- Environments: https://developer.younium.com/documentation/environments
- Paging, filters, versioning: https://developer.younium.com/documentation/developer-resources/developer-resources
- Invoices: https://developer.younium.com/api-s/api-2.1/invoices (OpenAPI `youniumv2-prod.json`, "Younium API (production-westeurope)", version 2.1)
- Accounts: https://developer.younium.com/api-s/api-2.1/accounts
- Changelog: https://developer.younium.com/changelog (empty)

## API version and auth

- API 2.1, the official and default version; the `api-version: 2.1` header is sent explicitly.
- Key: Younium user menu → Privacy & Security → Personal Tokens → Generate Token gives a client ID and secret key.
  `POST https://api.younium.com/auth/v2/token` (US: `api.us.younium.com`) with `{ clientId, secret }` returns a JWT
  (24 hours), sent as `Authorization: Bearer`. `legal-entity` header when the tenant has several legal entities.
- The JWT (not the secret) is carried in the preview rows for the import clicks.

## Endpoints and paging

- `GET /Invoices?filter=invoiceDate ge datetime'<from>' and invoiceDate le datetime'<to>' and (status eq 'Posted' or status eq 'Settled')&orderBy=invoiceDate asc&pageSize=100&pageNumber=<n>`
  (100 is the documented maximum; `invoiceLines` are included in the list response). Younium answers HTTP 400 when
  nothing matches, which is shown as an empty period.
- `GET /Invoices/{id}` (fresh copy at import), `GET /Accounts/{id}` (organizationNumber, invoiceEmailAddress,
  defaultInvoiceAddress), `GET /Invoices/invoiceDownloadAttachment/{invoiceId}` (posted PDF).

## Subrequest budget

- Fetch: 1 token + 1 per 100 invoices, at most 20 pages (then "choose a shorter period"). Worst case 21.
- Import one: Younium 3 (invoice, account, PDF) + ReAI order lookup 1, VAT codes and accounts 2, customer lookup 1 to 3,
  customer create 0 or 1, order 1, invoice import 1. At most 12.

## ReAI endpoints

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=younium-<id>&status=all` (duplicate check; an order without invoice is reused)
- `GET /api/vat-codes?usage=customer_invoice`, `GET /api/chart-of-accounts/accounts?accountNumberPrefix=3&limit=500`
- `GET /api/customers` (organizationNumber, email, name), `POST /api/customers`
- `POST /api/orders`, `POST /api/invoices/import` (`source=younium`, `sourceInstance=<region>:<legal entity>`,
  `externalId`=invoice id, `number`, `accounting=book`, `snapshotLines`, `originalPdf`, `paymentReference`=ocrNumber,
  `payableRoundingAmount`=totalRoundingAmount)

## Accounting mapping

- Line net = `subtotal`, VAT = `tax`, rate = `taxRate` (a fraction below 1 is read as percent × 100); the VAT must match
  the rate within one øre. Output VAT code by rate; 0 % lines use the code chosen on the form (fritatt or unntatt).
- Revenue account: the line's `recognizedRevenue.code` when it is a 3xxx account in ReAI, else 3000, 3010, 3020 or 3100
  by rate.
- Credit invoices (`invoiceType` Credit) with positive amounts are negated and imported as credit notes without due date.
- Currency from the invoice. ReAI converts foreign currency at its own rate on the issue date (no company amounts sent).
- Left in Younium: drafts, cancelled, on-account invoices, invoices without number or whose lines do not add up.

## Caveats

- Not verified against a live tenant; mapping follows the published OpenAPI.
- Lines posted to deferred revenue in Younium are booked as revenue on the invoice date in ReAI.
- Payments are not imported; match them against the bank in ReAI.

## Vendor contact

contact@younium.com (https://www.younium.com/contact).

Last verified: 2026-11-28
