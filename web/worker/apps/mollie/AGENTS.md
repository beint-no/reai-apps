# Mollie Settlement Reconcile

Route `/app/mollie/`. Docs pages: `web/content/{nb,en}/web-apps/mollie/index.md`.

## Vendor API

Current documentation (read before changing any provider call):

- https://docs.mollie.com/reference/list-settlements.md (GET /v2/settlements, OpenAPI embedded)
- https://docs.mollie.com/reference/get-settlement.md (GET /v2/settlements/{id} with `periods`; rounding note)
- https://docs.mollie.com/docs/settlement-report.md (deductions and costs)
- https://docs.mollie.com/reference/authentication.md (API keys, advanced access tokens)
- https://docs.mollie.com/reference/pagination.md
- https://docs.mollie.com/llms.txt (index and changelog notes)
- https://www.mollie.com/no

- API version: Mollie API v2 (only current version).
- Auth: advanced access token (`access_…`) created by an admin under Developers → API keys (https://my.mollie.com/dashboard/developers/api-access-tokens) with `settlements.read`; sent as `Authorization: Bearer <token>`. Website profile API keys (`live_…`) cannot read settlements and are rejected before any call.
- Endpoint: `GET https://api.mollie.com/v2/settlements?year=<y>&month=<m>&currencies=<company currency>&limit=250`, cursor paging by following `_links.next.href` (checked to stay on the same endpoint), at most 4 pages per month. The docs do not say which date `year`/`month` filters on, so the previous month is read too and settlements are kept by `settledAt` (Oslo day) in the chosen month, `status` `paidout`.
- Fields read: `id`, `reference` (bank reference), `settledAt`, `status`, `amount{currency,value}` (decimal string), `invoiceId`, `periods.<year>.<month>.revenue[].amountGross` and `.costs[].amountGross`.
- `GET /v2/settlements/{id}` for each paid-out settlement of the month whose list row has no `periods` (the list
  example shows `"periods": {}`), four at a time, at most 25 per review; later ones are listed but not bookable.
- Subrequests: 2 to 8 list calls plus one detail call per settlement (typically 3 to 30), 1 ReAI bank
  reconciliation read (plus the bank list on page load).
- Vendor status: Mollie B.V. (Netherlands), no Norwegian entity in Brreg; mollie.com/no sells to Norwegian merchants with NOK settlement and Vipps.

## ReAI API

Contract: https://app.reai.no/agentsapi/public. Endpoints used (through `web/worker/lib/reconcile.js`):

- `GET /api/company-banks`
- `GET /api/bank-reconciliations/{bankId}?month=&include=pending_transactions`

## Accounting mapping

Payout = `amount`; fees column = sum of `costs[].amountGross`; detail shows payment volume (sum of `revenue[].amountGross`) and the Mollie invoice id. Matching uses the shared ±8 day rule with the settlement reference.

Settlement parts from every `periods.<year>.<month>` (values summed at four decimals, then rounded to øre):
`revenue[]` `amountGross` by `method`: `refund` refunds, `chargeback` chargebacks, `rollingreserve` balance at
Mollie, `kickback`/`shiftedfee`/`applicationfee`/`authorizationreversal` other, payment methods customer
payments. `costs[]` are "the fees withheld": fees `-amountGross` with `amountVat` as stated VAT. Mollie rounds
each deduction and settles the difference on its invoice, so a difference of at most one øre per cost line is
booked as fee rounding; a larger one makes the settlement not bookable. Documented example: 86.10 - 43.20 -
3.146 = 39.754, `amount` 39.75 (fees booked 3.15).

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/mollie/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Mollie on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default (payment services are VAT exempt). The user can choose `86` (reverse charge on services bought from abroad) when the provider's invoices say so, and `1` (25 % input VAT included) when the costs carry `amountVat`. Mollie's help centre says VAT on fees is reverse charged for other EU/EEA countries and not applied outside the EU; Norway is not named.
- With input VAT, only fee parts where the provider states VAT get code `1`; ReAI computes the VAT from the
  gross fee, so check it against the stated VAT.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Mollie settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.

## Caveats

No live verification (no credentials). Mollie withholds its costs from the settlement and sends a monthly invoice as a receipt (`invoiceId`; help centre: "in most cases the amount due will be zero"); do not book that invoice again. Chargeback lines and their sign are not shown in any example. Contact: partners@mollie.com (docs.mollie.com/llms.txt).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28.
