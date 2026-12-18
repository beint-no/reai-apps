# Stripe Import

Route `/app/stripe/`. Docs pages: `web/content/{nb,en}/web-apps/stripe/index.md`. Export: `handleStripe`.

Migration helper: imports simple fully paid zero VAT Stripe invoices as historical ReAI invoices (`accounting=none`) and stages simple active subscriptions in ReAI with automatic billing off.

Payout settlements (`payouts.js`): lists paid payouts that arrived in a month, matches them against pending ReAI bank transactions and books one review voucher per payout from the balance transactions it paid out.

## Vendor docs

- Invoices: https://docs.stripe.com/api/invoices/list, https://docs.stripe.com/api/invoices/object
- Subscriptions: https://docs.stripe.com/api/subscriptions/list, https://docs.stripe.com/api/subscriptions/object
- Pagination: https://docs.stripe.com/api/pagination
- Auth and restricted keys: https://docs.stripe.com/keys, https://docs.stripe.com/keys/restricted-api-keys
- Rate limits: https://docs.stripe.com/rate-limits
- Changelog and upgrades: https://docs.stripe.com/changelog, https://docs.stripe.com/upgrades
- Payouts: https://docs.stripe.com/api/payouts/list, https://docs.stripe.com/api/payouts/object
- Balance transactions: https://docs.stripe.com/api/balance_transactions/list, https://docs.stripe.com/api/balance_transactions/object
- Reporting categories: https://docs.stripe.com/reports/reporting-categories; payout reconciliation: https://docs.stripe.com/payouts/reconciliation
- Fee VAT: https://support.stripe.com/questions/taxes-on-stripe-fees-for-norway-based-businesses

## API version

`Stripe-Version: 2026-11-18.endive`, the latest GA release in the changelog on 2026-11-28 (`.preview` versions are not used). Endive's only breaking release was 2026-09-30; 2026-10-28 and 2026-11-18 are additive and none touch invoices, subscriptions or list paging. Subscription periods are read from `items.data[].current_period_end` (moved there in Basil).

## Auth

Restricted key (`rk_live_` / `rk_test_`) from Dashboard → Developers → API keys → Create restricted key, with read on Customers, Invoices and Subscriptions (import) or on Balance and Payouts (payout settlements). Sent as `Authorization: Bearer <key>`. Test-mode payouts are shown but cannot be booked.

## Endpoints

- `GET /v1/account` (account id for `sourceInstance` and the subscription marker)
- `GET /v1/invoices?status=paid&limit=100[&created[gte]=<Oslo midnight>]&starting_after=<last id>`
- `GET /v1/subscriptions?status=active&limit=100&expand[]=data.customer&starting_after=<last id>`
- `GET /v1/invoices/{id}`, `GET /v1/subscriptions/{id}?expand[]=customer`
- `GET /v1/payouts?arrival_date[gte]&arrival_date[lt]&status=paid&limit=100&starting_after` (UTC month bounds; `arrival_date` is the bank day at 00:00 UTC), at most 3 pages
- `GET /v1/balance_transactions?payout=<po_…>&limit=100&starting_after` for each standard automatic payout with `reconciliation_status=completed`, four payouts at a time

## Paging, rate limits, subrequests

- Cursor paging with `starting_after` and `has_more`, at most 5 pages of 100 per list; a note asks for a later start date when more exist.
- Stripe allows 100 requests per second per account in live mode (25 in a sandbox) and 25 per second per endpoint; one action stays far below that. 429 is reported, not retried.
- Preview: 1 account + 1 to 5 invoice pages + 1 to 5 subscription pages + ReAI customers pages + products pages + VAT codes (typically 6 to 10).
- Import invoice: 2 Stripe + 4 ReAI = 6.
- Payout review: 1 payouts page + 1 balance transaction page per payout (more for payouts over 100 transactions), capped at 40 Stripe calls; payouts beyond the cap are listed as not loaded and cannot be booked. Plus 1 ReAI bank reconciliation read. Stage subscription: 2 Stripe + customer, product, VAT codes, subscription list pages, a detail read only for existing rows with the same start date and interval, and the create (typically 7 to 8).

## ReAI endpoints

- Preview: `GET /api/customers?archived=false` and `GET /api/products?archived=false` (all pages), `GET /api/vat-codes?usage=customer_invoice`
- Actions: `GET /api/customers/{id}`, `GET /api/products/{id}` (ids from the preview, re-validated against the Stripe email and zero VAT code)
- `POST /api/invoices/import` (idempotent on source + externalId; changed data returns 409)
- `GET /api/subscriptions?customerId`, `GET /api/subscriptions/{id}`, `POST /api/subscriptions`

## Accounting mapping

- Invoice: one order item on the chosen zero VAT non-stock product, `price = total / 100`, payment on `paid_at`; `accounting=none`, so no revenue or VAT is posted again.
- Only invoices with zero tax, no credit notes, balances or overpayment and amount paid = total are eligible.
- Subscription: one line (`unit_amount / 100`, quantity), start date = next Stripe period end, interval 1 or 12 months, `automaticBillingGeneration=false`.
- Currency must equal the company currency and be one of NOK, EUR, USD, GBP (two decimal currencies). Dates are Europe/Oslo days of Stripe Unix timestamps.
- Customer: unique active ReAI customer whose email or invoice email equals the Stripe email.

## Payout settlement mapping

Per balance transaction: `amount` is gross, `fee` what Stripe withheld, `net = amount - fee`. By `reporting_category`: `charge`/`charge_failure` customer payments, `refund`/`refund_failure`/`partial_capture_reversal` refunds, `dispute`/`dispute_reversal` chargebacks, `fee`/`platform_earning*` fees, `tax` fees with stated VAT ("typically a tax on Stripe fees"), `payout_reversal` and everything else other; every transaction's `fee` is a fee part (`fee_details` type `tax` as stated VAT). The payout's own transaction (`payout`) is skipped, so the parts sum to the payout `amount` (the reconciliation guide example: 10000 - 2000 = 8000). Negative payouts book a credit on the bank.

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/stripe/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Stripe on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default (payment services are VAT exempt). The user can choose `86` (reverse charge on services bought from abroad) when the provider's invoices say so, and `1` (25 % input VAT included) when Stripe adds VAT to the fees. Stripe Payments Europe, Limited (Ireland) contracts Norwegian accounts and charges Norwegian VAT on fees to accounts without a Norwegian organisation number.
- With input VAT, only fee parts where the provider states VAT get code `1`; ReAI computes the VAT from the
  gross fee, so check it against the stated VAT.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Stripe settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.

## Caveats

- Whether `GET /v1/account` needs an extra restricted key permission was not verified; the UI asks for read on Account too.
- Subscription duplicate detection relies on the marker in `internalComment`.
- Manual and instant payouts cannot be itemized (`payout` filter is for automatic payouts only); they are listed for matching but not bookable.
- Payouts in another currency than the ReAI company are listed but not bookable.

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
