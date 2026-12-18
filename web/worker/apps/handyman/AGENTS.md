# Handyman

Route `/app/handyman/`. Docs pages: `web/content/{nb,en}/web-apps/handyman/index.md`.

Imports issued Handyman (GSGroup) invoices and credit notes as booked ReAI invoices (`POST /api/invoices/import`, accounting `book`). Separately fetches completed service orders with hours, labour and materials, and lets the user stage each as a ReAI order and log its hours as a ReAI timesheet entry.

## Vendor docs

- Swagger (reference): https://hmapi.gsgroup.io:19000/swagger/ui/index, spec https://hmapi.gsgroup.io:19000/swagger/docs/v1
- API overview: https://support.gsgroup.no/hc/en-us/articles/9651307325713
- API key in ControlCenter: https://support.gsgroup.no/hc/en-us/articles/17674524711441
- Remote https access: https://support.gsgroup.no/hc/en-us/articles/17762953047953
- Orders query parameters (Status, LastChanged, PageSize, StartIndex): https://support.gsgroup.no/hc/en-us/articles/11054099455633 (updated 2026-04-28)
- No changelog page; the Swagger is the only version (`v1`).

## API version

Handyman API `v1` (only version published). The API is self hosted on the customer's Handyman server; the user enters its public https address (SSRF guarded).

## Auth

Headers `apiKey` (set in Handyman ControlCenter, Integration tab) and `HandymanClientId` (client number).

## Endpoints

- `GET /api/orders?status=2&lastChanged=<from>T00:00:00&pageSize=100&startIndex&dateTimeBehaviour=0` (Completed = 2; finish date filtered locally on `OrderHead.ActualFinishDate`, else `FinishDate`; `ExcludeFromInvoice` and `OrderHead.IsInternalOrder` skipped)
- `GET /api/orders/{id}/salarycoderegistrations?pageSize=1000` (`Amount`, `Unit` 0 = hours, `CustomerPrice`, `Rejected`, `ExcludeFromInvoice`)
- `GET /api/orders/{id}/materials?pageSize=1000` (`Quantity`, `CustomerPrice`, `ExcludeFromInvoice`), skipped when `OrderHead.FixedPrice` is set
- `GET /api/customers/{id}` (`CustomerName`), once per unique `InvoiceCustomerReference.Id`, else `CustomerReference.Id`
- Issued invoices (`Invoice_GetInvoices`): `GET /api/invoices?invoicetypes=1&startDate=<from>T00:00:00&endDate=<to>T23:59:59&exported=false&pageSize=100&startIndex&dateTimeBehaviour=0` (`invoicetypes` 0 = draft, 1 = invoice; `exported=false` dropped when the user ticks "include exported"). Fields: `Id`, `InvoiceNumber`, `InvoiceDate` (also filtered locally), `DueDate`, `Description`, `TotalPrice`, `Vat`, `VatPercent`, `RoundOff`, `Kid`, `InvoiceType` (0 Invoice, 1 CreditNote, 2 Rentenota, 3 InvoiceFee), `CustomerReference.Id`, `VatPercent` of `HoursList`/`MaterialList`/`EquipmentServiceFeeList` rows not `ExcludedFromInvoice`.
- `GET /api/customers/{id}` per unique invoice customer (`CustomerName`, `VATNumber`, `Email`).

## Paging, limits, budget

Orders: `startIndex` paging by 100, at most 5 pages. At most 12 orders per fetch; details run 4 at a time. Fetch worst case 5 + 12 * 3 = 41 subrequests, plus ReAI customer pages for name matching. No documented rate limit or maximum page size. Create order: 2 ReAI subrequests. Log hours: 2.

Invoices: at most 2 pages of 100, 40 invoices and 20 unique customers per fetch (else a clear error), customers 4 at a time: 22 Handyman calls plus ReAI customers (max 5 pages), VAT codes, accounts and invoices (max 3 pages), worst case 32. Import click: 2 to 6 ReAI calls (order lookup, customer lookups/create when unmatched, order, import).

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- Page load: `GET /api/customers?archived=false`, `GET /api/employees`, `GET /api/projects`
- `GET /api/orders?externalReference=handyman-HM-<id>&status=all` then `POST /api/orders` (`customerId`, `currencyCode` NOK, `daysUntilDue`, `issueDate`, `orderDate`, `externalReference`, `orderLines[{itemName, quantity, unitPrice}]`)
- `GET /api/timesheets?employeeId&startDate&endDate` (duplicate check on comment prefix `[Handyman HM-<id>]`) then `POST /api/timesheets`
- Invoice fetch: `GET /api/customers` (match on organisation number, email, exact name), `GET /api/vat-codes?usage=customer_invoice`, `GET /api/chart-of-accounts/accounts?accountNumberPrefix=3`, `GET /api/invoices?startDate&endDate` (number already in ReAI)
- Invoice import: `GET /api/orders?externalReference=handyman-<clientId>-invoice-<Id>&status=all` (skip when `invoiceId` is set, reuse the order otherwise), `GET`/`POST /api/customers` when unmatched, `POST /api/orders` (one line, `sendEhf: false`), `POST /api/invoices/import` (`source=handyman`, `sourceInstance=<client number>`, `externalId=<Id>`, `number`, `issueDate`, `dueDate` for invoices only, `paymentReference=Kid`, `payableRoundingAmount=RoundOff`, `accounting=book`, `automaticRemindersEnabled=false`, `orderId`, one `snapshotLines` entry)

## Accounting mapping

One order line per Handyman order, ex VAT: fixed price, else sum of `Amount * CustomerPrice` for registrations plus `Quantity * CustomerPrice` for materials, rounded per line to øre. VAT code is omitted, so ReAI uses the customer default (code 3 domestic). Hours are logged on the order's finish date.

Invoices: one snapshot line per invoice, `netAmount = TotalPrice`, `taxAmount = Vat`, `payableRoundingAmount = RoundOff`; credit notes (type 1) are negated when positive and imported without due date. VAT code: ReAI output code for `VatPercent` (prefers 3/31/33), exempt then outside scope for 0%. Account `3000`, or `3100` for 0%, must exist in ReAI. Payments are not imported; the bank match in ReAI settles them.

## Caveats

- The API must be published over https by the customer's IT partner, otherwise the Worker cannot reach it.
- `CustomerPrice` has no description in the Swagger; treated as unit price. The preview must be checked.
- `OrderHead.VATRate` is not mapped; orders with other VAT than the ReAI default need the VAT code changed in ReAI.
- Using the invoice customer before the order customer is an assumption.
- Orders over 24 hours cannot be logged as one timesheet entry.
- The Swagger names the invoice amount fields without describing them. `TotalPrice` is read as net and `Vat` as the VAT amount; an invoice whose `Vat` is not `VatPercent` of `TotalPrice` within 1 NOK is blocked, so a gross total cannot be booked as net. Whether `RoundOff` is already in `TotalPrice` is not documented; check rounded invoices.
- Invoices whose rows have different VAT rates, interest notes (type 2) and fee notes (type 3) are listed but not imported.
- The original invoice PDF (`/api/invoices/{invoiceId}/documents/{documentId}/data`) is not attached; ReAI renders its own PDF from the snapshot.
- Credit notes are not allocated to the original invoice; use the ReAI credit note allocation.
- Invoice numbers must not collide with numbers already used in ReAI (ReAI returns 409).

Last verified: 2026-11-28.
