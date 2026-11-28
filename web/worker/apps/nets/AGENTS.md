# Nexi Checkout Payout Reconcile

Route `/app/nets/`. Docs pages: `web/content/{nb,en}/web-apps/nets/index.md`.

Reads Nexi Checkout (formerly Nets Easy) payouts for one month and matches them against pending
ReAI bank transactions. The result downloads as CSV, and each payout can be booked as a review voucher.

## Vendor docs

- Reporting API reference: https://developer.nexigroup.com/nexi-checkout/en-EU/api/reporting-v1/
- Environments and auth: https://developer.nexigroup.com/nexi-checkout/en-EU/api/
- Keys: https://developer.nexigroup.com/nexi-checkout/en-EU/docs/access-your-integration-keys/
- Changelog: https://developer.nexigroup.com/nexi-checkout/en-EU/change-log/

## API version

Reporting API v1 (`/report/v1/...`), the only version. No sunset announced; the 2026 changelog
has no Reporting API entries. Deprecated fields `feeVATpercent` and `vatAmount` are not read.

## Auth

The merchant copies the live secret key from the Nexi Checkout portal (Company > Integration).
Sent as `Authorization: <secret key>` with no scheme. Keys starting with `test-` go to
`https://test.api.dibspayment.eu`, all others to `https://api.dibspayment.eu`.
`merchantNumber` is only for partner keys and is sent only when entered.

## Endpoints

- `GET /report/v1/payouts?fromDate&toDate&currency&pageNumber&pageSize=100[&merchantNumber]`:
  full dates, zero based `pageNumber`, documented default page size 100 (no maximum stated).
  `currency` is the ReAI company currency (documented server-side filter).
  Reads `id`, `reference`, `date`, `currency`, `amount`, `fees`, `feeTaxAmount`, `chargedAmount`,
  `refundedAmount`, `depositedAmount` (all minor units, positive magnitudes).
- Paging stops on a short page or when `numberOfPayouts` is reached; more than 20 pages (2000
  payouts) throws instead of truncating.

## Budget and limits

One review: 1 Nexi call for a normal month (one per 100 payouts) plus 1 ReAI call. The page
load makes 1 ReAI call for banks. No rate limits documented; `429` gives a wait message.

## ReAI API

- `GET /api/company-banks` (via `loadActiveBanks`)
- `GET /api/bank-reconciliations/{bankId}?month&include=pending_transactions`

## Accounting mapping

`amount` is the net payout to the bank; `fees` is what Nexi withheld. Settlement parts: customer payments
`chargedAmount`, refunds `refundedAmount`, fees `fees`, and `depositedAmount` (paid in by the merchant) as a
balance at Nexi. No formula is documented; both reference examples satisfy `amount = chargedAmount -
refundedAmount - fees` (143550 - 106050 - 3197 = 34303 and 74140 - 3190 - 5248 = 65702).

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/nets/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Nexi Checkout on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: always VAT code `0`. The Reporting API states `feeTaxAmount` is "always 0 since there is no taxation on the fee", and Nexi operates in Norway as Nets Denmark A/S NUF (terms 17.2.1), so reverse charge is not offered.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Nexi Checkout settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.
- The review itself is unchanged: 1 Nexi call per 100 payouts plus 1 ReAI call.

## Caveats

- Keys are accepted with or without the type prefix; a test key without `test-` would go to the
  live host and be rejected.
- Not tested against a live key.
- Chargebacks and adjustments exist only per payment action (`GET /report/v1/payouts/{id}`), not in the
  payout summary. A payout that includes them does not add up and cannot be booked; book it by hand.
- How `depositedAmount` enters `amount` is not documented; the add-up check guards it.

Last verified: 2026-11-28
