# SendRegning Invoices to ReAI

Route `/app/sendregning/`. Docs pages: `web/content/{nb,en}/web-apps/sendregning/index.md`.

Purpose: fetch the invoices and credit notes dated in one month from SendRegning (Unit4 AS) and import each into ReAI
with its SendRegning number, lines, VAT rate and KID, booked as a normal ReAI invoice (receivable, sales, output VAT).
Works for ongoing use (SendRegning for invoicing, ReAI for accounting) and as a migration path.

## Vendor docs

- Overview and getting started: https://sendregning.github.io/
- Auth: https://sendregning.github.io/guides/authentication/, https://sendregning.github.io/guides/lifecycle/
- Versioning: https://sendregning.github.io/guides/versioning/ (header `API-Version: 1.0`)
- Pagination: https://sendregning.github.io/guides/pagination/ (`perPage`, `page`, `Link` header with `rel="next"`)
- Rounding: https://sendregning.github.io/guides/rounding/
- Invoices: https://sendregning.github.io/api/invoices/list/, https://sendregning.github.io/api/invoices/by-number/
- Credit notes: https://sendregning.github.io/api/credit-notes/list/
- Account: https://sendregning.github.io/api/originators/get/ (`GET /originators/current`), `GET /user/originators`
  (documented in https://sendregning.github.io/guides/general-ledger/ and the lifecycle guide)
- No changelog is published. Developer page: https://www.sendregning.no/utviklere

## API version

REST API version 1.0 on `https://www.sendregning.no` (the only version documented; sent explicitly as
`API-Version: 1.0`). There is no test environment; every call hits production. Only GET requests are used.

## Auth

HTTP Basic with the customer's own SendRegning login (email and password, UTF-8). No separate key exists. The
`Originator-Id` header picks the account when a login has several; without it the app calls `GET /user/originators`
and uses the only account, or asks for the ID listing the names and IDs. Credentials are used for one request and
never stored, and are not put in the page (the import posts the mapped document, not the login). Logins with
two-factor authentication have not been tested against Basic auth.

## Endpoints

- `GET /user/originators` (only when no account ID is entered).
- `GET /originators/current` with `Originator-Id`: account id, name and organisation number. The organisation number
  is compared with the ReAI company (`GET /api/company-settings`) and a mismatch is shown as a warning.
- `GET /invoices/paid`, `/invoices/due`, `/invoices/not-due` with `from`/`to` (invoice date, month bounds),
  `perPage=100`, `page`; deduplicated by number and filtered locally on `invoiceDate`.
- `GET /invoices/credit-notes?perPage=100&page=N` (no date filter documented), filtered locally on `invoiceDate`;
  stops when the `Link` header has no `next` or a whole page predates the month (the list is assumed newest first).
- Fields used: `number`, `creditedInvoiceNumber`, `invoiceDate`, `dueDate`, `orderDate`, `deliveryDate`, `currency`,
  `kid`, `ourReference`, `yourReference`, `orderNumber`, `tax`, `total`, `currentBalance`, `recipient` (`name`,
  `email`, `organisationNumber`, `address.*`), `items[]` (`description`, `productCode`, `quantity`, `unitPrice`,
  `discount`, `taxRate`, `total`, `totalWithoutTax`).

## Subrequests per action

- Fetch: SendRegning 1 or 2 (account) + 3 (one page per state, at most 5 each) + 1 to 10 (credit notes) + ReAI 0 or 1.
  Normally 6 to 7, at most 28.
- Import one document: ReAI order duplicate check 1, VAT codes 1, customer lookup 1 to 3, customer create 0 or 1,
  order create 1, invoice import 1, and for a credit note invoice lookup 1 and credit application 1. At most 10.
- No SendRegning rate limits are documented; HTTP 429 is reported.

## ReAI API

Contract: https://app.reai.no/agentsapi/public. Endpoints used:

- `GET /api/company-settings` (organisation number check)
- `GET /api/vat-codes?usage=customer_invoice`
- `GET /api/customers` (`organizationNumber`, `email`, `name`), `POST /api/customers`
- `GET /api/orders?externalReference=sendregning-<account>-<invoice|credit>-<number>&status=all`, `POST /api/orders`
- `POST /api/invoices/import` (source `sendregning`, sourceInstance account id, externalId `<invoice|credit>-<number>`,
  number, issueDate, dueDate for invoices, accounting `book`, orderId, paymentReference = KID, payableRoundingAmount)
- `GET /api/invoices?invoiceNumber&type=invoice&startDate=2003-01-01&endDate`, `POST /api/invoices/{id}/manual-credit-note-applications`

## Mapping

- Amounts in minor units; currency from the document. Credit notes are signed negative (SendRegning publishes them
  with positive amounts), and imported as negative-total orders without due date.
- Lines: quantity, unit price and whole-number discount are kept when ReAI arrives at the same net amount; otherwise
  the line is quantity 1 at SendRegning's `totalWithoutTax` with the original quantity, price and discount in the
  name. Description-only lines become text lines (quantity 0, price 0).
- VAT rate to ReAI output VAT code from `GET /api/vat-codes?usage=customer_invoice` (25, 15, 12 %); 0 % uses code 52
  for foreign recipients when available, else the exempt code, else outside scope. Other rates are left in SendRegning.
- SendRegning rounds VAT per rate group, ReAI per line: the difference between SendRegning `total` and the ReAI order
  total (at most 1.00) is sent as `payableRoundingAmount`, so the receivable equals what the customer was billed.
- Customer matched by Norwegian organisation number, email, then exact name; else created. Country is a name in
  SendRegning (for example `NORGE`); blank counts as Norway; Nordic countries, Germany and the UK are mapped, other
  countries require the customer in ReAI first.
- A credit note is applied to the credited invoice when that invoice is in ReAI and still has enough outstanding;
  otherwise the result says to apply it in ReAI.

## Caveats

- Not verified against a live account; mapping follows the documented responses. The published list example has
  invoice totals that do not match its lines; such documents are shown with a reason and not imported.
- Which state endpoint returns invoices that are fully credited or registered as lost is not documented; they may be
  missing from the fetch.
- Payments are not imported (historical payments create no bank postings in ReAI). Match payments in ReAI bank
  reconciliation; the KID is kept as payment reference.
- Original PDFs stay in SendRegning, which archives invoices as the bookkeeping rules require; ReAI generates its own
  layout. Foreign currency invoices use ReAI's exchange rate on the invoice date, not SendRegning's `international.exchangeRate`.
- The SendRegning number must be unique in the ReAI company; a collision with ReAI's own series returns 409.
- SendRegning's general ledger endpoints are for beta users only and are not used.

## Vendor contact

hjelp@sendregning.no (support and API test accounts, named on https://sendregning.github.io/ and
https://www.sendregning.no/kontakt-oss).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
