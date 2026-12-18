# INFO-Subscription Sales to ReAI

Route `/app/infosoft/`. Docs pages: `web/content/{nb,en}/web-apps/infosoft/index.md`.

Reads the invoices and credit notes Infosoft's INFO-Subscription issued in one month and books them as one balanced
review voucher in ReAI, postings dated per Oslo issue day: receivables against sales by VAT rate. Subscriber ledger,
payment matching and dunning stay in INFO-Subscription.

## Why a period voucher

Subscription publishers issue many small consumer invoices; INFO-Subscription keeps the subscriber ledger and matches
AvtaleGiro, Vipps, eFaktura and bank payments itself. Importing each invoice as a ReAI invoice would cost several
subrequests per invoice and duplicate that ledger, so the app books the sales journal totals instead.

## Vendor docs

- Getting started (base URL, S4-TenantId, credentials from Infosoft): https://docs.info-subscription.com/en/latest/general/getting-started.html
- Auth (ADB2C client_credentials, token URL, scope): https://docs.info-subscription.com/en/latest/general/auth.html
- API versioning: https://docs.info-subscription.com/en/latest/general/api-versioning.html
- OpenAPI: https://api.info-subscription.com/swagger/latest/swagger.json (UI https://api.info-subscription.com/swagger/)
- Changelog: https://docs.info-subscription.com/en/latest/changelog/changelog.html
- Support: https://docs.info-subscription.com/en/latest/reporting-bugs.html

## API version

OpenAPI 3.0.4, info.version `2018-01-01`, the only published spec (`latest`). INFO-Subscription versions per path;
`/invoice` and `/creditnote` are unversioned (equivalent to v1) and have no newer version or deprecation on
2026-11-28. `StartDate`/`EndDate` on these endpoints are deprecated, so `MinimumIssuedOn`/`MaximumIssuedOn` are used.

## Auth

No self-service registration: the tenant asks Infosoft support (support@infosoft.no) for API client credentials
(client ID and secret) and gets its tenant ID (GUID) from Infosoft. Token:
`POST https://prodlogins4.b2clogin.com/prodlogins4.onmicrosoft.com/B2C_1A_V2SIGNIN/oauth2/v2.0/token`
(form `grant_type=client_credentials`, `client_id`, `client_secret`, `scope=https://prodlogins4.onmicrosoft.com/api/.default`).
Calls send `Authorization: Bearer <token>` and `S4-TenantId: <tenant id>`. Credentials are never stored.

## Endpoints

- `GET https://api.info-subscription.com/invoice?MinimumIssuedOn&MaximumIssuedOn&State=Issued,Credited,Paid,WrittenOff[&OrganizationId]`
- `GET https://api.info-subscription.com/creditnote?MinimumIssuedOn&MaximumIssuedOn[&OrganizationId]`
- Window: month start minus one day to next month start plus one day (UTC), then filtered on the Europe/Oslo day of
  `issuedOn`. Open (draft) invoices are excluded.
- Fields: `number`, `issuedOn`, `state`, `seller.id.value`/`seller.name`, `buyer.name`, `taxTotals[]`
  (`taxGroup.percent`, `taxableAmount.value`, `taxAmount.value`), `taxInclusiveAmount`, `payableAmount` (`value`, `currency`).

## Paging and budget

The list endpoints have no paging parameters and return plain arrays, so one call each covers the month.
Fetch: token + invoices + credit notes = 3 subrequests. Book: `GET /api/vat-codes`, `GET /api/vouchers` (1 to 5 pages),
`POST /api/manual-vouchers` = 3 to 7. Rate limiting is described on the getting started page; 429 surfaces via `fetchJson`.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/vat-codes`: codes 3/31/33 must be vat_inclusive output VAT with the rate; code 5 for 0 %.
- `GET /api/vouchers?startDate=<last day>&endDate=<last day>&includeReversed=true`: duplicate check on
  `INFO-Subscription sales YYYY-MM` (plus the first 8 characters of the organization ID when given).
- `POST /api/manual-vouchers` with `date` = last day of the month, `reviewReason`, postings from `pairVoucherRows`
  (one balanced group per issue day, `postingDate` = issue day).

## Mapping

Per issue day: debit 1570 (clearing receivable; 1500 is the ReAI customer subledger) with `payableAmount`; credit
sales gross per tax group: 25 % 3000/code 3, 15 % 3010/31, 12 % 3020/33, 0 % 3100/5 (zero-rated, such as
newspapers). Difference between payable and amount including VAT (at most 1.00) goes to 7790 with code 0. Credit
notes are booked in reverse; their amounts are normalised by the sign of the document, since the sign is not documented.
Amounts are decimals in major units, converted with `Math.round(x*100)`. Currency comes from the documents and must
equal the ReAI company currency.

## Not booked (shown as problems, booking blocked)

Documents in another currency, non-Norwegian VAT rates, VAT totals that do not add up, or payable amounts more than
1.00 from the amount including VAT. Payments, refunds, reminder fees and write-offs are not booked: bank receipts are
booked against 1570 in ReAI.

## Caveats

- Not verified against a live tenant; mapping follows the OpenAPI schemas (no example payloads published).
- No paging: a tenant with a very large month may hit Worker memory limits; filter per organization.
- Several selling organizations in one tenant require the organization ID (error otherwise).
- Booking is only offered for completed months.
- Vendor contact: support@infosoft.no (API contact in the OpenAPI spec and https://infosoft.as/contact-us/).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
