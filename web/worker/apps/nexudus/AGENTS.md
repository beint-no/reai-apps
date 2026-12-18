# Nexudus Invoices to ReAI

Route `/app/nexudus/`. Docs pages: `web/content/{nb,en}/web-apps/nexudus/index.md`.

Purpose: list issued Nexudus customer invoices (CoworkerInvoices) and credit notes created in a period and import each
one into ReAI as a booked invoice with the original number, lines and VAT.

## Vendor docs

- Index: https://learn.nexudus.com/llms.txt, REST reference index https://learn.nexudus.com/_llms/rest-api.txt
- Base URL: https://learn.nexudus.com/rest-api/overview (`https://spaces.nexudus.com/api`)
- Auth: https://learn.nexudus.com/rest-api/authentication
- Invoices: https://learn.nexudus.com/rest-api/billing/get-coworkerinvoices, https://learn.nexudus.com/rest-api/billing/get-coworkerinvoices-by-id
- Lines: https://learn.nexudus.com/rest-api/billing/get-coworkerinvoicelines, https://learn.nexudus.com/rest-api/billing/get-coworkerinvoicelines-by-id
- Changelog: none for the REST API; pages are generated from the live entity model.

## API version and auth

- Nexudus REST API (unversioned, `https://spaces.nexudus.com/api`).
- No API keys: a Nexudus administrator (full administrator or roles CoworkerInvoice-List, CoworkerInvoice-Read,
  CoworkerInvoiceLine-List/Read) logs in with `POST /api/token` (form encoded `grant_type=password`, `username`,
  `password`, `totp` when 2FA is on). The bearer token (valid 7 days) is carried in the preview rows; the password is not.

## Endpoints and paging

- `GET /billing/coworkerinvoices?page=&size=100&orderBy=CreatedOn&dir=0&CoworkerInvoice_Draft=false&CoworkerInvoice_Void=false&from_CoworkerInvoice_CreatedOn=&to_CoworkerInvoice_CreatedOn=[&CoworkerInvoice_Business=<location id>]`,
  following `HasNextPage`. No maximum page size is documented (default 25); 100 is requested.
- `GET /billing/coworkerinvoices/{id}` at import.
- `GET /billing/coworkerinvoicelines?CoworkerInvoiceLine_CoworkerInvoice=<id>&size=60&orderBy=Position`. The search
  omits `TaxAmount` and `TaxRate` (documented "partial records"), so `GET /billing/coworkerinvoicelines/{id}` is read
  per line unless the invoice has no VAT, or VAT of exactly 25 % on positive lines (25 % is the highest Norwegian rate,
  so no mix reaches it) and the rounded per line VAT adds up to the invoice `TaxAmount`.
- The invoice has no issue date field; `CreatedOnLocal` (location time zone) is used.

## Subrequest budget

- Fetch: 1 token + 1 per 100 invoices, at most 20 pages. Worst case 21.
- Import one: Nexudus 2 + at most 30 line reads (invoices with more lines are left out) + ReAI 6 to 8. Worst case 40.

## ReAI endpoints

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=nexudus-<id>&status=all` (duplicate check; an order without invoice is reused)
- `GET /api/vat-codes?usage=customer_invoice`, `GET /api/chart-of-accounts/accounts?accountNumberPrefix=3&limit=500`
- `GET /api/customers` (organizationNumber from `BillToTaxIDNumber`, email from `CoworkerBillingEmail`, name), `POST /api/customers`
- `POST /api/orders`, `POST /api/invoices/import` (`source=nexudus`, `externalId`=invoice id, `number`, `accounting=book`,
  `snapshotLines`, `paymentReference` when `PaymentReference` is a KID)

## Accounting mapping

- Line net = `SubTotal` (after line discounts), VAT = `TaxAmount`, rate = `TaxRate`; only 25, 15, 12 and 0 % are accepted.
- Revenue account: `FinancialAccountCode` when it is a 3xxx account in ReAI, else 3000, 3010, 3020 or 3100 by rate.
- 0 % lines use the code chosen on the form: unntatt (office rent outside the VAT Act, default) or fritatt.
- Credit notes (`CreditNote`) with positive amounts are negated and imported without due date.
- Currency from `CurrencyCode`; ReAI converts foreign currency at its own rate on the issue date.
- Customers without a valid Norwegian organisation number are created as private customers.

## Caveats

- No documented PDF endpoint, so no original PDF is attached.
- Not verified against a live account; mapping follows the documented example records.
- Payments are not imported; match them against the bank in ReAI.

## Vendor contact

support@nexudus.com (developer add-on approvals, https://learn.nexudus.com/developers/add-ons).

Last verified: 2026-11-28
