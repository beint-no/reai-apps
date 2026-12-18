# Walley Settlement Reconcile

Route `/app/walley/`. Docs pages: `web/content/{nb,en}/web-apps/walley/index.md`.

Lists Walley settlements paid out in one month, matches each payout against pending ReAI bank
transactions, exports a CSV and optionally books each settlement as a review voucher.

## Vendor docs

- Overview: https://dev.walleypay.com/docs/reports/overview
- Auth: https://dev.walleypay.com/docs/reports/authentication
- Hosts: https://dev.walleypay.com/docs/reports/endpoints
- Reference: https://dev.walleypay.com/docs/reports/settlements-api/search, https://dev.walleypay.com/docs/reports/settlements-api/settlements, https://dev.walleypay.com/docs/reports/settlements-api/settlement-types
- OpenAPI: https://dev.walleypay.com/openapi/walley-api.json
- Changelog: https://feed.walleypay.com/ (product feed; no API changelog or version number published)

## API version

Reports API on `https://api.walleypay.com/reports` (unversioned paths). No newer version or
sunset announced as of the verification date.

## Auth

Merchant Hub: name menu > Manage Organization > Create new > Api key gives a client ID and secret.
`POST https://api.walleypay.com/oauth2/v2.0/token` (form: `client_id`, `client_secret`,
`grant_type=client_credentials`, `scope=a3f3019f-2be9-41cc-a254-7bb347238e89/.default`, the
documented PROD scope), then `Authorization: Bearer <access_token>`. One token per action.

## Endpoints used

- `GET /reports/settlements?query=startDate:>=<month start - 45d> AND endDate:<=<month end> AND currency:<company currency>&page=N&perPage=1000`
  (documented query syntax; perPage max 1000). Stops at `metaData.numberOfPages`, max 5 pages.
  `paidOutAt` is not filterable, so payouts are kept when `paidOutAt` (ISO with offset) falls in
  the month on the Europe/Oslo calendar.

## Budget per action

Review: 1 token + 1 settlements page (normal) + 1 ReAI bank read = 3 subrequests. No rate limits
documented; 429 surfaces as an HTTP error via `fetchJson`.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/company-banks` (page load, bank picker)
- `GET /api/bank-reconciliations/{bankAccountId}?month&include=pending_transactions`

## Mapping

Payout = `totalAmount` (decimal, major units) to minor units with `Math.round(x*100)`; fees =
`|compensations|`; currency from the settlement; reference = `reference` (only present when the
merchant enabled settlement references) or the settlement id. Matching uses
`lib/reconcile.js` (amount, ±8 days, reference in bank text).

Settlement parts (decimal major units, signed as returned): `captured` customer payments, `refunded`
refunds (negative in the example), `compensations` fees ("all Walley fees for the settlement period",
negative in the example PDF), `adjustments` other, `ingoingBalance` balance carried from the previous
settlement. Net payout `totalAmount`. The documented search example balances: 0 + 103000 - 3000 + 0 + 0 =
100000.

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/walley/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Walley on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default (payment services are VAT exempt). The user can choose `86` (reverse charge on services bought from abroad) when the provider's invoices say so. Walley is a brand of Norion Bank AB (Sweden); some Walley fees are "subject to VAT" with VAT as a separate `SettlementVatCost` row, which country's VAT is not documented.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Walley settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.

## Caveats

- Whether fees are deducted or invoiced depends on the merchant agreement.
- Settlements with `totalAmount <= 0` (negative carried balance) are not listed.
- Amount units and the sign of `compensations` are inferred from the example; not verified live. A settlement
  whose parts do not add up to `totalAmount` cannot be booked.
- Settlements with `totalAmount <= 0` are not listed; their balance reaches the next settlement as
  `ingoingBalance` and is booked there on the clearing account.
- Which settlement field DirectPayment, Kickback and credited customer fees fall into is not documented.
- The example PDF does not add up; do not build arithmetic from it.
- Merchant Services contact: help@walley.se (dev portal footer).

Last verified: 2026-11-28
