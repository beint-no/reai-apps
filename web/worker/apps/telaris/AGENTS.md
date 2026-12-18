# Telaris Invoices to ReAI

Route `/app/telaris/`. Docs pages: `web/content/{nb,en}/web-apps/telaris/index.md`.

Purpose: list Telaris invoices and credit notes for a date range and import each one into ReAI with its Telaris
number, rows, VAT, KID and original PDF (ReAI books it). Telaris is the operational ERP for trades, marine and
service companies (Telaris AS, 912171752).

## Vendor docs

- Developer portal: https://api.telaris.no/ (key flow, API products, v2 versus v3)
- API v3 reference: https://api.telaris.no/api/docs/v3, OpenAPI 3.1: https://api.telaris.no/api/docs/v3.json
- API v2 reference: https://api.telaris.no/api/docs (OpenAPI: https://api.telaris.no/api/docs.jsonopenapi)
- Accounting overview: https://telaris.no/integrasjon

## API version

API v3, revision `3.2026.10` (`https://api.telaris.no/api/v3`). v3 is the newest version and the only one with
invoices: v2 has customers, orders and products only. The v3 operations used are badged PREVIEW ("can be called
through api.telaris.no, but the design may still change"); operations badged COMING (such as
`POST /finance/invoice/{id}/exported`) do not work yet and are not used. Each key is bound to the revision current
when it was created, and breaking changes ship only in a new revision announced 90 days ahead.

## Auth

A Telaris administrator creates an API user (Admin, Users) with the scopes `finance.invoice.read` and `customer.read`
and hands over its public key (`sk_prod_…`, valid 14 days). The customer logs in at api.telaris.no, chooses
Add new API connection, pastes it and gets the private key (`pk_prod_…`, shown once). Calls send
`Authorization: Bearer <pk>`; api.telaris.no routes to the key's instance. Never stored; the key round trips in a
hidden form field for the per invoice import, as in Qondor.

## Endpoints

- `GET /finance/invoice/list?invoiceDateFrom&invoiceDateTo&exportStatus=pending(optional)&page=N&pageSize=1000`
  (rows included). Page 2 onwards sends `cursor` from `page.cursor`; stops when the cursor is null. Max 3 pages.
- `GET /finance/invoice/{id}` (fresh copy at import time).
- `GET /customer/{id}` (only when the customer is not found in ReAI by organization number).
- `GET /finance/invoice/{id}/pdf` (optional; skipped on error or over 10 MiB).

Errors use `{ result, message, error { code, message, hint } }`; `AUTH_SCOPE`, `NOT_LICENSED` and 429 with
`Retry-After` are shown to the user.

## Subrequest budget

- Fetch: 1 per 1000 invoices, at most 3.
- Import one: Telaris invoice 1, ReAI order duplicate check 1, VAT codes 1, customer lookup 1 to 3, Telaris customer
  0 or 1, customer create 0 or 1, order 1, PDF 1, invoice import 1. At most 11.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=telaris-invoice-<oid>&status=all` (duplicate check; an order without invoice is
  reused after a failed import)
- `GET /api/vat-codes?usage=customer_invoice`
- `GET /api/customers` (organizationNumber, email, name), `POST /api/customers`
- `POST /api/orders` (orderLines with itemName, quantity, unitPrice, discount, vatCode; issueDate and orderDate = invoice date)
- `POST /api/invoices/import` (source `telaris`, sourceInstance `telaris`, externalId = Telaris OID, number =
  invoiceNo, issueDate, dueDate for invoices only, accounting `book`, orderId, paymentReference = KID,
  payableRoundingAmount = rounding, originalPdf)

## Mapping

- Amounts are decimals in the invoice currency, converted to minor units with `Math.round(x*100)`; currency from
  `currency`. Rows: `netAmount`, `vatPct`, `vatAmount`, `quantity`, `unitPrice`, `discountPct`. When
  quantity × unitPrice × (1 − discount) does not equal `netAmount` exactly (or the discount is not whole, as ReAI
  requires), the row is sent as quantity 1 at the net amount with the original quantity and price in the name.
- VAT code: ReAI output VAT code with the row rate; 0 % uses the exempt code.
- Credit notes (`type: creditnote`) are imported as negative orders without due date; the sign is normalised from
  `grossTotal`, since the docs do not state it.
- Customer: ReAI customer by Norwegian `orgNo`, then the Telaris customer's invoice email or email, then exact name;
  otherwise created from `GET /customer/{id}` (invoice address, else main address; country ISO code).
- Comment: Telaris order number, project name and our reference. Customer reference becomes buyerReference.

## Left in Telaris

Invoices with `exportStatus: exported` (already sent to an accounting system by Telaris' own integration),
written off invoices, invoices without rows, currency or dates, and invoices whose rows or totals do not add up.

## Caveats

- Not verified against a live instance; the Accounting API product is "Planned Q4 2026" on the portal and the
  finance endpoints are PREVIEW, so fields may change. Recheck the OpenAPI before changing code.
- Foreign currency invoices are booked with ReAI's exchange rate on the invoice date, not Telaris' `currencyRate`.
- Payments are not imported (match them in ReAI bank reconciliation); credit notes are not applied to their invoice
  automatically. Telaris account, department and project on rows are not mapped (ReAI picks the sales account).
- The import cannot mark invoices as exported in Telaris until that endpoint leaves COMING.

## Vendor contact

support@telaris.no (also post@telaris.no), https://telaris.no/kontakt-oss.

Last verified: 2026-11-28
