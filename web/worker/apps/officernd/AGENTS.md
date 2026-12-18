# OfficeRnD Invoices to ReAI

Route `/app/officernd/`. Docs pages: `web/content/{nb,en}/web-apps/officernd/index.md`.

Purpose: list OfficeRnD Flex invoices and credit notes issued in a period and import each one into ReAI as a booked
invoice with the original number, lines, VAT and PDF.

## Vendor docs

- Index: https://developer.officernd.com/llms.txt
- Application and credentials: https://developer.officernd.com/docs/creating-an-application-in-officernd
- Token: https://developer.officernd.com/docs/authentication
- Paging and filters: https://developer.officernd.com/docs/building-queries
- v2 migration, rate limits: https://developer.officernd.com/docs/api-v2-migration-guide
- Payments (invoices, credit notes): https://developer.officernd.com/reference/paymentscontroller_getitems_apiv2,
  https://developer.officernd.com/reference/paymentscontroller_getitem_apiv2,
  https://developer.officernd.com/reference/paymentscontroller_getpaymentdocuments_apiv2
- Revenue accounts: https://developer.officernd.com/reference/revenueaccountscontroller_getitems_apiv2
- Companies and members: https://developer.officernd.com/reference/companiescontroller_getitem_apiv2,
  https://developer.officernd.com/reference/memberscontroller_getitem_apiv2

## API version and auth

- API v2 (Flex), `https://app.officernd.com/api/v2/organizations/{orgSlug}`. v1 is the older, breaking predecessor.
- Key: OfficeRnD admin → Settings → Data & Extensibility → Developer Tools → create an application with read
  permissions, then View gives the client ID and secret. `POST https://identity.officernd.com/oauth/token` (form,
  `grant_type=client_credentials`, scope `flex.billing.payments.read flex.billing.payments.documents.read
  flex.billing.revenueAccounts.read flex.community.companies.read flex.community.members.read`); token valid 1 hour and
  carried in the preview rows (the secret is not). The OpenAPI fragments name `/auth/token`; the guide's `/oauth/token` is used.

## Endpoints and paging

- `GET /payments?documentType=invoice|creditNote&date[$gte]=<from>T00:00:00.000Z&date[$lt]=<to+1>T00:00:00.000Z&$limit=50&$sort=date:asc[&$cursorNext=]`
  (50 is the maximum; `cursorNext` null ends). Lines are part of the payment record.
- `GET /payments/{id}` at import, `GET /payments/{id}/documents` (PDF url), `GET /revenue-accounts` (code per id),
  `GET /companies/{id}` (billingDetails: billingName, registrationNumber, vatNumber, billingAddress) or `GET /members/{id}`.
- Rate limit: 400 reads per minute and 20,000 per day per integration; 429 shows a wait message.

## Subrequest budget

- Fetch: 1 token + 1 per 50 documents, at most 20 pages. Worst case 21.
- Import one: OfficeRnD 4 to 7 (payment, revenue accounts, customer, documents, PDF file) + ReAI 6 to 8. At most 15.

## ReAI endpoints

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/orders?externalReference=officernd-<id>&status=all` (duplicate check; an order without invoice is reused)
- `GET /api/vat-codes?usage=customer_invoice`, `GET /api/chart-of-accounts/accounts?accountNumberPrefix=3&limit=500`
- `GET /api/customers`, `POST /api/customers` (company, or private for a member without organisation number)
- `POST /api/orders`, `POST /api/invoices/import` (`source=officernd`, `sourceInstance`=org slug, `externalId`, `number`,
  `accounting=book`, `snapshotLines`, `originalPdf`)

## Accounting mapping

- Line VAT = `taxAmount`, line net = `total` minus `taxAmount` (total includes tax and discount), rate = `taxPercent`;
  only 25, 15, 12 and 0 % are accepted, and lines must add up to `amount`.
- Revenue account: the revenue account `code` when it is a 3xxx account in ReAI, else 3000, 3010, 3020 or 3100 by rate.
- 0 % lines use the code chosen on the form: unntatt (office rent, default) or fritatt.
- Credit notes with positive amounts are negated and imported without due date.
- Left out: drafts and voided documents, overpayments.

## Caveats

- Field semantics of `price`, `subTotal` and `total` on lines are loosely described; the add-up check blocks surprises.
- The document URL host is not documented; any public https host is accepted and only `%PDF` content is attached.
- Not verified against a live organisation. Payments are not imported; match them against the bank in ReAI.

## Vendor contact

support@officernd.com (https://developer.officernd.com/docs/creating-an-application-in-officernd).

Last verified: 2026-11-28
