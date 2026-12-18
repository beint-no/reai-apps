# Contracting Works Invoices to ReAI

Route `/app/contracting/`. Docs pages: `web/content/{nb,en}/web-apps/contracting/index.md`.

Purpose: list the invoices Contracting Works issued in one month (Oslo calendar, `invoicedUTC`) and import each
into ReAI with its Contracting Works number: a ReAI order with the invoiced lines, then `POST /api/invoices/import`
with `accounting=book`. Read only on the Contracting Works side.

## Vendor docs

- Repository (docs, schema, examples): https://github.com/ContractingWorks/ClientAPI
- Auth: https://github.com/ContractingWorks/ClientAPI/blob/main/Doc/Devinco.Connect.md and
  `Examples/ReadAndWrite/AuthenticationApi/DevincoConnect.json`, `Examples/ReadAndWrite/Program.cs`
- GraphQL read API: https://github.com/ContractingWorks/ClientAPI/blob/main/Doc/ClientApi.GraphQL.md,
  `Examples/ReadAndWrite/DETAILED.md` (filter syntax), `Examples/ReadAndWrite/schema.graphql`
- Write API field docs (InvoiceDto, InvoiceLineDto, InvoiceLineTypeEnum): `Examples/ReadAndWrite/WriteApi/ContractingWorks.json`
- Hosts: `Examples/ReadAndWrite/README.md` (Deploying to production)
- Changelog: partner release notes on https://support.contracting.works/hc/no ("Versjonslogg partnere"); API change
  mailing list via asmund@contracting.works (Doc/Reference.md).

## API version

GraphQL Client API (unversioned; schema in the repo, last pushed 2025-08-15). Write API is v3 but is not used.

## Auth

The Contracting Works integration team issues an integration user for the customer's client (tenant): client ID,
subject ID and API key. `POST https://connect.devinco.com/Token/GenerateAccessTokenAsJson` with
`{ subjectId, apiKey, clientId: 1, tenantId: <client ID> }` returns `{ accessToken, validFromUTC, validToUTC }`.
Calls send `Authorization: Bearer <accessToken>`. Credentials are never stored; the short lived token is kept in the
preview form so each import does not log in again.

## Endpoints

- `POST https://contracting-prod-clientapi-graphql.contracting.works/client/{clientId}/graphql`
  - List: `invoices(take: 200, skip, filter: "sys_Deactivated = false & invoiceNumber != null & invoicedUTC >= '<month start - 1 day>' & invoicedUTC < '<next month + 1 day>'", orderBy: [{ path: "invoiceNumber" }])`
    with `invoiceLines` nested; kept when `invoicedUTC` falls in the month in Europe/Oslo.
  - Import: `invoices(take: 1, filter: "invoiceId = <id>")` with the same fields.
  - Fields: `invoiceId invoiceNumber invoicedUTC dueDate isCreditNote vATFree netAmount grossAmount transferredUTC
    customerReference project { code name } customer/debtorCustomer { name name2 organizationNumber email private
    countryId customerNumber invoice_Address/default_Address { address1 address2 postalNumber postalPlace countryId } }
    invoiceLines { invoiceLineText enum_InvoiceLineTypeId enum_InvoiceLineType { textId } quantityInvoice
    salesPriceInvoice calc_InvoiceAmount vATFree vATRate { ratePercent } }`.
  - GraphQL errors arrive as HTTP 200 with `errors`; they are shown as errors.

## Subrequests per action

- Fetch: token 1 + GraphQL 1 per 200 invoices (max 5) = normally 2, at most 6.
- Import one: GraphQL 1, ReAI order duplicate check 1, VAT codes 1, customer lookup 1 to 3, customer create 0 or 1,
  order create 1, invoice import 1. At most 9.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=contracting-invoice-<clientId>-<invoiceId>&status=all` (duplicate check; an
  existing order without an invoice is reused for the import)
- `GET /api/vat-codes?usage=customer_invoice`
- `GET /api/customers` (organizationNumber, email, name), `POST /api/customers`
- `POST /api/orders` (customerId, currencyCode NOK, daysUntilDue, issueDate, orderDate, externalReference,
  buyerReference, comment, orderLines itemName/quantity/unitPrice/vatCode)
- `POST /api/invoices/import` (source `contracting-works`, sourceInstance client ID, externalId invoiceId, number
  invoiceNumber, issueDate, dueDate, accounting `book`, orderId). Identical retries return the same invoice.

## Mapping

- Issue date: Oslo day of `invoicedUTC` (the formal invoice date; `invoiceDate` is obsolete per InvoiceDto docs).
  Due days from `dueDate`, else 14.
- Lines: Text and Sum lines (InvoiceLineTypeEnum) and zero lines are skipped. Net = `calc_InvoiceAmount` (fallback
  quantityInvoice × salesPriceInvoice) in øre. If quantity × rounded price does not equal the net, the line is sent as
  quantity 1 at the net. VAT rate from `vATRate.ratePercent`, 0 when the line or invoice is `vATFree`; mapped to a
  ReAI output VAT code (exempt code for 0 %).
- Guard: line nets must equal `netAmount` and net plus VAT must equal `grossAmount` (1 øre per line tolerance),
  otherwise the invoice stays in Contracting Works with a reason.
- Customer: `debtorCustomer` when set, else `customer`; matched by organization number, email, then exact name; else
  created with the invoice address (or default address).
- Project code and name go to the order comment; `customerReference` to buyerReference.

## Left in Contracting Works (shown, not imported)

Credit notes (`isCreditNote`), invoices without number or lines, and invoices whose lines do not add up.

## Caveats

- Not verified against a live tenant; built from the repo schema and DTO docs. The textId values of
  `enum_InvoiceLineType` are not documented; if they do not contain Text/Sum, the totals guard stops the invoice.
- The Invoice has no currency field; NOK is assumed and the ReAI company must use NOK.
- Credentials come from the Contracting Works integration team (not self service). An invoice already transferred
  to another accounting system (`transferredUTC`) is flagged in the preview but can still be imported.
- Payments are not imported; register them in ReAI (bank reconciliation).

## Vendor contact

asmund@contracting.works (API change notifications, Doc/Reference.md in the vendor's ClientAPI repository);
sales jantore@contracting.works (https://www.contracting.works/kontakt/).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
