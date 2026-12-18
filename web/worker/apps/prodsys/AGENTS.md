# ProdSys Invoices to ReAI

Route `/app/prodsys/`. Docs pages: `web/content/{nb,en}/web-apps/prodsys/index.md`.

Purpose: list the invoices issued in ProdSys (production ERP by PSIT Software AS) in a date range and import each one
into ReAI with its ProdSys invoice number, KID, lines, VAT and customer. ReAI books them.

## Vendor docs

- OpenAPI 3 spec: https://app.prodsys.com/api/swagger/v1/swagger.json (Swagger UI https://app.prodsys.com/api/swagger/index.html)
- Developer docs: https://intercom.help/ProdSys/en/collections/14516394-developer-documentation
- Token guide: https://intercom.help/ProdSys/en/articles/11970034-how-to-assign-roles-and-generate-a-token-for-an-api-account-in-prodsys
- Developer page: https://prodsys.com/no/developers.html
- No public changelog.

## API version

ProdSys API `v1` (the only version in the spec), base `https://app.prodsys.com/api`. The `api.prodsys.no` /
`api.prodsys.com` hosts in the marketing examples do not serve the API.

## Auth

The customer creates the key: Contacts, Employees (add "API Account"), then System, User (add that employee as an
active user, role Web API USER plus access to invoices, expiry date, Generate token). The spec's only security scheme is
the `X-Token` header, which is what we send. The Intercom guide shows `Authorization: Bearer`; a bogus Bearer returns
401 and a bogus X-Token 500 on 2026-11-28, so the live header choice is not proven. Never stored.

## Endpoints

- `GET /orders/categories?OnlyAccessible=true` (OrderCategory `id`): checks the account can see category `Faktura`.
  The id is not enumerated in the spec; it is the invoice category in ProdSys' own web client category list.
- `GET /orders?CategoryId=Faktura&From&To&IncludeCompleted=true&Number=<page>&Size=500` (paged
  `{ items: OrderSummaryWithUserCapabilities[], maxItems }`). Kept locally when `categoryNumber` is set and
  `invoiceDate` (date part) is inside the range. `Number` is assumed 1-based.
- `GET /orders/{id}` (OrderWithUserCapabilities) for one invoice: `categoryNumber` (invoice number), `invoiceDate`,
  `paymentDate` (due date), `paymentCode` (KID), `currency.code`, `customer` (Contact: name, organizationNumber,
  invoiceEmail/email), `invoiceAddress` (ContactAddress: address, postCode, city, countryCode),
  `summary` (OrderSummary `netPriceCurrency`, `vatCurrency`, `grossPriceCurrency`), `orderLines`
  (OrderLineSummary `header`, `qty`, `description`, `unitPriceCurrency`, `netUnitCurrency`, `discountPercentage`,
  `vatRatePercent`).

## Subrequests per action

- Fetch: categories 1 + order pages 1 to 4 = at most 5.
- Import one: ProdSys 1, ReAI order duplicate check 1, VAT codes and invoice settings 2, customer lookup 1 to 3,
  customer create 0 or 1, order create 0 or 1, invoice import 1. At most 10.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=prodsys-invoice-<id>&status=all` (duplicate check; an order without invoice is reused)
- `GET /api/vat-codes?usage=customer_invoice`, `GET /api/invoice-settings`
- `GET /api/customers?organizationNumber|email|name`, `POST /api/customers`
- `POST /api/orders` (orderLines itemName, quantity, unitPrice, discount, vatCode; issueDate, orderDate, daysUntilDue,
  externalReference, buyerReference from customerReference)
- `POST /api/invoices/import` (source `prodsys`, sourceInstance ProdSys `ownerId`, externalId order id, number
  `categoryNumber`, issueDate, dueDate, paymentReference KID, accounting `book`, orderId)

## Mapping

- Line net in invoice currency = `qty × netUnitCurrency` in minor units. When `unitPriceCurrency × qty × (100 −
  discount)` gives the same net with a whole discount, the line keeps unit price and discount; otherwise it is sent as
  quantity 1 at the net (`name (qty)`). Header lines and empty lines are skipped.
- Lines must add up to `summary.netPriceCurrency` and the rate VAT to `summary.vatCurrency` (1 øre per line), else the
  invoice is left in ProdSys with the reason.
- VAT code from `vatRatePercent` (output VAT, 0 % uses the exempt code). Revenue accounts follow the ReAI VAT code.
- Negative total: imported as a credit note (no due date, daysUntilDue 0). Apply it to the invoice in ReAI.
- Customer by Norwegian organization number, email, then exact name; else created (country from the invoice address,
  `NO` when a valid Norwegian organization number exists).

## Caveats

- Not verified against a live account. `GET /orders` and the date filter field (`From`/`To`) are not described beyond
  the parameter list; results are filtered again on `invoiceDate`.
- `paymentDate` is read as the due date only when it is on or after the invoice date; otherwise ReAI's default due days apply.
- `isExported` (sent to another accounting system by ProdSys) is shown, not changed; there is no documented endpoint
  to mark an invoice as exported without running ProdSys' own accounting export.
- Original PDFs are not imported; ReAI generates its own layout.
- Payments are not imported; register them in ReAI (bank reconciliation).

## Vendor contact

post@prodsys.com (https://prodsys.com/no/contact.html; the only address on the site).

Last verified: 2026-11-28
