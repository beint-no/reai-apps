# OPERA Cloud Daily Revenue to ReAI

Route `/app/opera-cloud/`. Docs pages: `web/content/{nb,en}/web-apps/opera-cloud/index.md`.

Purpose: read one business date of OPERA Cloud financial postings (net and VAT breakdown) through OHIP and book one
balanced ReAI review voucher: revenue per transaction code and VAT rate, payments per payment code, and the change in
the guest and AR ledger. Legacy on premises OPERA 5 has no OHIP and is not supported.

## Vendor docs

- OHIP user guide: https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/c_gs.htm
- Hotelier quick start (OCIM): https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/t_quick_start_for_hoteliers_uat_ocim.htm
- Auth (OCIM): https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/c_authenticating_to_oracle_hospitality_property_apis_ocim.htm
- Environments: https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/t_environments_gateways_and_credentials.htm
- Specs: https://github.com/oracle/hospitality-api-docs (`rest-api-specs/security/v1/publishedoauth.json`,
  `rest-api-specs/property/v1/cshasync.json` "OPERA Cloud Cashiering Asynchronous API" 26.3.0.0)

## API version and auth

- Cashiering Async API `/csh/async/v1` (spec 26.3.0.0), OAuth API `/oauth/v1` (26.2.0.0).
- Who can get credentials: a property on OPERA Cloud Foundation whose chain Oracle has onboarded to OHIP (on OCI). The
  property's own OPERA Cloud admin assigns DEVELOPERPORTALACCESS, opens the Developer Portal Environments tab and copies
  gateway URL, client ID, client secret, enterprise ID and scope, and registers an application (application key)
  subscribed to the Cashiering Async API. No partner contract is needed.
- `POST {gateway}/oauth/v1/tokens`: Basic `clientId:clientSecret`, `x-app-key`, `enterpriseId` header, form
  `grant_type=client_credentials&scope=<scope>`. API calls send `Authorization: Bearer`, `x-app-key`, `x-hotelid`.
- The gateway must be an `https` host under `oraclecloud.com` or `oracle.com`. The token and app key are carried in the
  "Check again" form; the client secret is not.

## Endpoints

- `POST /csh/async/v1/hotels/{hotelId}/financialPostingsNetVat` `{ hotelId, timeSpan { startDate, endDate } }` (one
  date; the API allows 15 days) → 202 with `Location` of the status resource (status id = last path segment).
- `HEAD …/financialPostingsNetVat/{statusId}`: 200 `Status: Processing` with `Cache-Control: max-age` (shown, then the
  user clicks "Check again"), 201 `Completed`.
- `GET …/financialPostingsNetVat/{statusId}`: `financialPostings[]` with `posting` and `postingBreakdown`
  (grossAmount, netAmount, taxes[]); 204 means no postings. `hasMore` true stops with an error.

## Subrequest budget

- Fetch: token 1 + start 1 + HEAD 1 (+ GET 1 when ready) = 4. Each "Check again": HEAD 1 (+ GET 1).
- Book: 3 (manual vouchers on the date, VAT codes, POST).

## ReAI endpoints

- `GET /api/vouchers?startDate&endDate&voucherType=manual` (duplicate marker `OPERA <hotelId> <date>`)
- `GET /api/vat-codes`
- `POST /api/manual-vouchers` (rows via `pairVoucherRows`, currency from the postings, review reason)

## Accounting mapping

- Guest ledger effect of a posting = `debitAmount − creditAmount`; when both are missing, revenue uses
  `postingBreakdown.grossAmount` and payments `−postedAmount`.
- `transactionType` Revenue and Wrapper: credited gross, grouped by transaction code and the VAT rate that
  taxes / net gives (25, 15, 12 or 0 % within one øre; anything else blocks the day). Account from the mapping field,
  else 3000, 3010, 3020 or 3100 by rate. Output VAT code with `amountBasis` vat_inclusive.
- `Payment`: debited per payment code, account from the mapping field, else 1580.
- The balance is the change in the guest and AR ledger, on the account typed on the form (default 1570).
- A ReAI company in another currency than the postings is refused.

## Caveats

- Not verified against a live OHIP environment and the spec has no examples. The debit and credit convention and the
  handling of Wrapper (package) postings follow the field descriptions only; the preview must be checked against the
  OPERA trial balance before booking.
- City ledger (AR) transfers are payments in OPERA and land on the account mapped for that payment code.
- Deposits and advance payments are not split out.

## Vendor contact

hospitality-integrations_ww@oracle.com (OHIP integrations, named on the hotelier quick start page).

Last verified: 2026-11-28
