# GPS Insight Field Service Invoices to ReAI

Route `/app/servicebridge/`. Docs pages: `web/content/{nb,en}/web-apps/servicebridge/index.md`.

Purpose: list invoices from GPS Insight Field Service Management (the ServiceBridge platform, renamed by GPS Insight)
for a period and import each one into ReAI as a booked invoice with its number, due date and VAT.

## Vendor docs

- Swagger UI: https://cloud.servicebridge.com/developer/index (versions v1.0 to v4.5)
- Swagger 2.0 document: https://cloud.servicebridge.com/api/v4.5 ("Public API Methods v4.5", contact "GPS Insight Field Service Management")
- Product: https://www.gpsinsight.com/field-service/field-service-management-software/
- Changelog: none published; the version list in Swagger UI is the only history.

## API version and auth

- Public API v4.5 (newest in the Swagger UI list; v4.6 and v5 return 404).
- No API key: a user logs in with `POST /api/v4.5/Login` `{ UserId, Password }`; `Data` is the session key, sent as the
  `sessionKey` query parameter. The session key (not the password) is carried in the preview rows.
- Error `PublicApiDisabled` means GPS Insight has not enabled the Public API for the account; the user is told to ask
  GPS Insight support.

## Endpoints and paging

- `GET /api/v4.5/Invoices?dateFromFilter=<from>T00:00:00&dateToFilter=<to>T23:59:59&includeDeleted=false&page=&pageSize=500&sessionKey=`
  (500 is the documented maximum; stops when a page is short or `TotalCount` is reached; dates are re-checked locally).
- `GET /api/v4.5/Invoices/{id}?sessionKey=` at import.
- Every response is `{ Success, Error { Message, Value, Code }, Data }`.

## Subrequest budget

- Fetch: 1 login + 1 per 500 invoices, at most 10 pages. Worst case 11.
- Import one: 1 invoice + ReAI order lookup 1, VAT codes and accounts 2, customer lookup 1 or 2, customer create 0 or 1,
  order 1, invoice import 1. At most 9.

## ReAI endpoints

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=servicebridge-<id>&status=all` (duplicate check; an order without invoice is reused)
- `GET /api/vat-codes?usage=customer_invoice`, `GET /api/chart-of-accounts/accounts?accountNumberPrefix=3&limit=500`
- `GET /api/customers` (email, name), `POST /api/customers` (company when `CompanyName` is set, else private, country NO)
- `POST /api/orders`, `POST /api/invoices/import` (`source=servicebridge`, `externalId`=Id, `number`=InvoiceNumber,
  `accounting=book`, one `snapshotLines` entry)

## Accounting mapping

- `InvoiceDto` has no lines, no currency and no tax rate. One ReAI line carries `Subtotal` with `TaxTotal` as VAT; the
  rate is the one of 25, 15 or 12 % that `TaxTotal / Subtotal` gives within 2 øre, or 0 % when `TaxTotal` is 0. Other
  ratios (several rates on one invoice) are left for manual booking.
- `Subtotal + TaxTotal` must equal `Total`. A negative total is imported as a credit note.
- Sales account: the account typed on the form, else 3000, 3010, 3020 or 3100 by rate. 0 % uses fritatt or unntatt as chosen.
- Currency: the ReAI company currency (the API carries none).

## Caveats

- Invoice lines and products live on work orders (`WorkOrderLines`); a line level import would need one work order read
  per job and is not done.
- No organisation number in the API; customers are matched by email, then name.
- Not verified against a live account. Payments (`GET /Payments`) are not imported; match them against the bank in ReAI.

## Vendor contact

marketing@gpsinsight.com (organisation contact in the page data of https://www.gpsinsight.com/contact-us/).

Last verified: 2026-11-28
