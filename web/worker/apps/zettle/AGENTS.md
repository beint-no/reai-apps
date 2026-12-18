# PayPal POS (Zettle) Reconcile

Route `/app/zettle/`. Docs pages: `web/content/{nb,en}/web-apps/zettle/index.md`.

Lists PayPal Point of Sale (formerly Zettle) payouts from the liquid account for one month, matches
them against pending ReAI bank transactions, exports a CSV and optionally books each payout as a review
voucher.

## Vendor docs

- Finance API overview: https://developer.zettle.com/docs/api/finance/overview
- Reference (v2): https://developer.zettle.com/docs/api/finance/reference
- Fetch transactions guide: https://developer.zettle.com/docs/api/finance/user-guides/fetch-account-transactions
- Account balance guide: https://developer.zettle.com/docs/api/finance/user-guides/fetch-account-balance
- v1 to v2 migration (card types merged into `PAYMENT`/`PAYMENT_FEE`): https://developer.zettle.com/docs/api/finance/finance-api-migration-guide
- Auth (assertion grant): https://developer.zettle.com/docs/api/oauth/user-guides/set-up-app-authorisation/set-up-authorisation-assertion-grant
- API key link: https://developer.zettle.com/docs/get-started/user-guides/create-app-credentials/create-app-credentials-for-self-hosted-app/create-credentials-self-hosted-app
- The GitHub repo iZettle/api-documentation is deprecated since 2022-05-09; do not use it.
- Changelog: none published on the portal.

## API version

Finance API v2 (`https://finance.izettle.com/v2`); v1 is deprecated. No v3 or sunset announced.

## Auth

The merchant creates an API key at https://my.zettle.com/apps/api-keys (the UI links it
prefilled with `?name=ReAI&scopes=READ:FINANCE`) and copies the client ID shown with it.
`POST https://oauth.zettle.com/token` (form: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`,
`client_id`, `assertion=<API key>`), then `Authorization: Bearer <access_token>`. One token per action.

## Endpoints used

- `GET /v2/accounts/liquid/balance?at=<month start>` and `?at=<month end>` (ISO 8601 with zone; "any
  transaction after that point will be ignored") for `data.totalBalance` and `currencyId` (transactions carry
  no currency).
- `GET /v2/accounts/liquid/transactions?start&end&limit=10000&offset`, all transaction types,
  `start` inclusive, `end` exclusive, UTC `YYYY-MM-DDThh:mm:ss`, set to 00:00 Europe/Oslo of the
  month bounds. `limit` max 10000; next page only when a full page returns (max 5).

## Budget per action

Review: 1 token + two balances and the first page in parallel + 1 ReAI bank read = 5 subrequests.
No rate limits documented; 429 gives a retry message.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/company-banks`
- `GET /api/bank-reconciliations/{bankAccountId}?month&include=pending_transactions`

## Mapping

Negative `PAYOUT` amounts (minor units, string or number) become payouts of `-amount`; positive
PAYOUT (PayPal Wallet back to liquid) is ignored. A `FAILED_PAYOUT` with the same originating
uuid removes the payout. Date = Oslo day of `timestamp` (UTC, offset optional). Reference = the
uuid. Both `originatingTransactionUuid` (guide and current reference) and the older `originatorTransactionUuid` and
both a bare array (reference) and `{ data: [...] }` (guide) are accepted.

## Settlement mapping

The Finance API has no payout-level breakdown. A payout pays out "the liquid account balance minus the minimum
account balance" (overview), so each payout is built from the transactions since the previous payout in time
order: balance before, `PAYMENT` (positive: customer payments, negative: refunds), `INVOICE_PAYMENT`,
`PAYMENT_FEE`/`INVOICE_PAYMENT_FEE`/`CASHBACK` as fees, `FROZEN_FUNDS` as chargebacks, failed payouts, Wallet
transfers, `ADJUSTMENT`, `ADVANCE*` and other types as other, and the balance left after the payout (minimum
balance) as balance kept. The running balance starts at the balance at the month start; booking is blocked
for the whole month when it does not end at the documented balance at the month end.

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/zettle/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at PayPal Point of Sale on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default (payment services are VAT exempt). The user can choose `86` (reverse charge on services bought from abroad) when the provider's invoices say so. PayPal (Europe) S.à r.l. et Cie, S.C.A. (Luxembourg) contracts Norwegian merchants; the API has no fee VAT field.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `PayPal Point of Sale settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.
- The review needs no extra transaction pages for the vouchers: all types come in the same call.

## Caveats

- That a FAILED_PAYOUT carries the voided payout's uuid is assumed; unmatched failures are only
  counted in a warning.
- With the PayPal linked model payouts can go to the PayPal Wallet, so some will not match a bank line.
  Leave those unticked in the settlement step; booking them would post a bank deposit that never came.
- Building a payout from the transactions since the previous one is derived from the documented payout rule
  and balances, not from a documented payout-to-transaction link. Not verified live.
- Cash, Swish, Vipps, MobilePay, gift card and Zettle invoice sales are not recorded in the Finance API, so
  iizy-style daily sales by VAT rate still need the Purchase API.
- Slug and URL stay `zettle`.

Last verified: 2026-11-28
