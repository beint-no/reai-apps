# Flow Retail Daily Accounting

Route `/app/flow-retail/`. Docs pages: `web/content/{nb,en}/web-apps/flow-retail/index.md`.

## Purpose

Books the Flow Retail accounting report as one balanced ReAI manual voucher per store and day, flagged for review,
with the Flow Retail report PDF attached. One action covers several stores and a date range (up to 31 days);
days already booked are skipped and every store and day gets its own status.

## Vendor docs

- OpenAPI (YAML, `info.version` 2.0.0): https://api.flowretail.com/v2/spec
- ERP guide (one accounting report per day after close; resolve the VAT list and accounting configuration once per run; double booking pitfalls): https://docs.flowretail.com/docs/integrations/erp.md
- Accounting report JSON: https://docs.flowretail.com/docs/developers/api-documentation/reports/accounting-report-for-stores-json-format.md
- Accounting report in Admin (sections: assets, sales and operating income, totals, accounts receivable): https://docs.flowretail.com/docs/day-to-day-operations/reports/accounting-report.md
- Accounting configs (VAT types, account numbers, treat codes): https://docs.flowretail.com/docs/developers/api-documentation/accounting-configs.md
- Auth and permissions: https://docs.flowretail.com/docs/developers/authentication.md
- Amounts: https://docs.flowretail.com/docs/developers/quantity-and-price-representation.md
- Paging: https://docs.flowretail.com/docs/developers/pagination-and-sorting.md
- Errors (`{ code, message, logId }`, no published rate limits): https://docs.flowretail.com/docs/developers/errors-and-troubleshooting.md
- Release notes (monthly, API section and "Removed"): https://docs.flowretail.com/docs/releases.md, latest https://docs.flowretail.com/docs/november-2026.md
- Developer contact: integration@flowretail.no

## API version and auth

- Flow Retail API v2, base `https://api.flowretail.com/v2` (stage `https://api.stage.flowretail.com/v2`); the only public version. No deprecations or removals for the endpoints used in the September to November 2026 release notes. October 2026: reports only cover stores the user has report access to; other stores are refused.
- Key: Flow Retail Admin, create an Integration user (API user) for the tenant, grant `REPORTING`, generate an integration token (shown once). API access from the Flow Pro plan.
- `Authorization: Bearer <integration token>`. The token is sent with the fetch and the book action from the page's form field, used for those requests only and never stored.

## Endpoints used

Fetch (preview):
- `GET /tenants/{tenantUid}/stores?pageNumber=1&pageSize=200[&storeOrganizationUid=]`: `storeUid`, `name`, `externalId`, `organizationUid`, `isActive`, `countryCode`, `vatNumber`. More than 200 stores is an error asking for the organization id. Stores are picked by id, name or `externalId`; all chosen stores must share one organization.
- `GET /vat?vatCountryCode=<store country>&pageNumber=1&pageSize=500`: `vatCodeUid`, `rate` (2500 = 25 %). Optional.
- `GET /tenants/{tenantUid}/stores/{storeUid}/accountingConfigs/vatTypes`: `balance` and `vatCodes[{ vatCodeUid, value }]`. Optional, once per store.
- `POST /tenants/{tenantUid}/reports/accounting` with `{ fromDate: day, toDate: day, organizationUid, storeUids: [storeUid] }`, once per store and day (`REPORTING`). Already aggregated, no paging.

Book:
- `POST /tenants/{tenantUid}/reports/accounting/download` with the same body plus `reportFormat: "PDF"` and `Accept: application/pdf` (raw file; a JSON answer with base64 `content` is also handled).

## Paging, limits, subrequest budget

- No rate limit is published; 429 is handled with `Retry-After`. Flow calls run four at a time.
- Fetch: 1 stores + 1 VAT list + 1 VAT types per store + 1 report per store and day, at most 40 (one store for 31 days is 34; 4 stores for 7 days is 34). Larger selections are refused before any report call.
- Book: fixed ReAI reads (VAT codes, departments, company settings, vouchers 1 to 3 pages, chart of accounts 1 per 10 accounts, company banks only for bank accounts) plus 3 per voucher (create, Flow PDF, ReAI upload), at most 8 vouchers per click: 29 in the mock run, under 40 worst case. Remaining days show "Next batch" and a button that books them.

## ReAI endpoints

- `GET /api/vouchers?startDate&endDate&voucherType=manual` (duplicates: description starts with `Flow Retail <store> <date>` or contains `<date> (<storeUid>)`; reversed vouchers do not block rebooking)
- `GET /api/vat-codes`, `GET /api/departments` (optional), `GET /api/company-settings` (optional, organization number check)
- `GET /api/chart-of-accounts/accounts?accountNumberPrefix=…&limit=100` (exists, not restricted, subledger type); a capped batch is retried per account
- `GET /api/company-banks` when a posting account is a bank subledger (`companyBankId`)
- `POST /api/manual-vouchers` with `reviewReason`, rows from `pairVoucherRows`; `POST /api/vouchers/{id}/attachments` (multipart `file`)

## Accounting mapping

- Amounts are integers with two implied decimals (øre), documented for the whole API. Signed = `debetAmount − creditAmount`.
- The four arrays share `AccountingPostSchema`. A posting repeated in several arrays is counted once; repeats within one array are kept. Booking is blocked unless debit equals credit.
- Every posting must carry the requested day in `date`, and the header `storeUid` must match.
- Optional account mapping `flow=reai` (one per line). Accounts that are not four digits are refused with a mapping hint; ReAI subledger accounts (customer, supplier, employee, asset, general) are refused, for example map 1500 to 1570.
- VAT: a report `vatCode` that is empty, `0` or the store's `balance` VAT type means no VAT. Rates are resolved from the Flow VAT list, either as a `vatCodeUid` or as a mapped VAT type `value` (a value mapped from different rates stays unknown).
- Revenue (ReAI account 3xxx with a VAT code) is posted including VAT with Flow's code when it is a ReAI `vat_inclusive` output code and its rate matches Flow's rate; otherwise the ReAI output code for Flow's rate. Unknown code and rate is an error.
- VAT on 27xx is added back to the revenue lines with the same code (proportional, remainder on the last line) after a rate check (tolerance 1.00 NOK or 1 %); no 27xx line is posted. A VAT line without a matching sales code is an error (margin scheme sales are not supported).
- Other lines use their account with VAT code 0. A store whose ReAI department has the same name gets `departmentId` on every posting.
- A store `vatNumber` that differs from the ReAI company's organization number blocks that store. Currency NOK; another ReAI company currency is refused. The current Oslo day can be previewed but not booked.

## Caveats

- How `asset`, `debet`, `credit` and `ledger` relate, and what the `totals` fields add up (`totalCreditAndAsset`), is not documented; deduplication plus the balance check is the guard. No example response is published and nothing is verified against a live tenant.
- Whether `vatCode` is the store's mapped VAT type `value` or Flow's `vatCodeUid` is not documented; both are resolved.
- Whether the report day follows the calendar day or the store's `cashReconciliationCutOffTime` is not documented.
- Whether a date range gives one aggregate per range or postings per day is not documented, so one report per day is requested.
- `ledger` lines for invoice sales are not tied to customers in the report; per customer booking would need `POST /tenants/{tenantUid}/receipts/search` and is not built.
- The permission for reading `accountingConfigs` and `/vat` is not declared in the spec; both lookups are optional.

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used only for the requests the user starts and are never stored.
- Vouchers use `pairVoucherRows` and real VAT codes from `GET /api/vat-codes`; never VAT code 0 plus a manual 2700 line.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28.
