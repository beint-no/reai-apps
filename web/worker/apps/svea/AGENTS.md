# Svea Checkout Settlement Reconcile

Route `/app/svea/`. Docs pages: `web/content/{nb,en}/web-apps/svea/index.md`.

Matches daily Svea Checkout payouts for one month against pending ReAI bank transactions, exports a CSV and
optionally books each payout as a review voucher.

## Vendor docs

- Reference: https://paymentsdocs.svea.com/docs/manage-order/reports/
- Auth: https://paymentsdocs.svea.com/docs/getting-started/authentication/
- Hosts and units: https://paymentsdocs.svea.com/docs/getting-started/before-you-start/

## API version

Payment Admin API `v2` reports (`/api/v2/reports`), the current and only reports version; no sunset announced.

## Auth

Checkout merchant ID and secret key issued by Svea with the Checkout agreement (ask Svea; no self service).
Reconciliation reports must be activated by Svea. Headers: `Timestamp: yyyy-MM-dd HH:mm:ss` (UTC) and
`Authorization: Svea base64(merchantId + ':' + UPPER(hex(SHA512(body + secret + timestamp))))`, body empty for
GET (the docs' code samples use upper hex). Secret never stored.

## Endpoints

`GET https://paymentadminapi.svea.com/api/v2/reports?date=YYYY-MM-DD&includeWithholding=true`. The endpoint
takes one date; no range or paging exists. Dates today or later are rejected by Svea, so the month is clipped
to yesterday (UTC). `404` means no report generated (no payout) and counts as an empty day; `400` stops with a
message to ask Svea to activate reports.

## Budget

- Review one month: up to 31 Svea requests (6 in parallel) plus 1 `GET /api/bank-reconciliations/{bankId}`
  in parallel. At most 32. Page load: 1 `GET /api/company-banks`.
- No rate limit documented; no retry logic.

## ReAI endpoints

`GET /api/company-banks`, `GET /api/bank-reconciliations/{bankId}?month&include=pending_transactions`
(via `web/worker/lib/reconcile.js`).

## Mapping

- Payout per `clientReports[]`: `paymentReport.sveaPaidAmountIncludingWithholding` ("paid amount including
  opening balance"), date `reconciliationDate`, currency `paymentReport.currency`.
- Fees: `feeAmountExcludingVat + feeVatAmount`.
- Settlement parts per client report: order rows (`rows[].nominalAmount`, "Order amount") as customer
  payments; rows with `creditId` or row type `Credit`/`ManualCredit` as refunds; `ManualChargeback` rows as
  chargebacks; debt rows (`OpeningBalanceDebt`, `ClosingBalanceDebt`, `DebtPayment`, `ManualBalanceDebt`)
  skipped; other row types as other. Fees `-(feeAmountExcludingVat + feeVatAmount)` with the VAT stated.
  `sveaPaidAmountIncludingWithholding - sveaPaidAmountExcludingWithholding` is the opening balance settled.
  Net payout `sveaPaidAmountIncludingWithholding`.
- Amounts are integer minor units (Long; before-you-start states minor units; example 39800 = 2 x 19900).
- Only payouts in the company currency are matched; others are counted as excluded. Zero or negative payouts
  are skipped.

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/svea/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Svea on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default, and `1` (25 % input VAT included) when the report states `feeVatAmount`. Svea Checkout is offered by Svea Bank AB, Filial i Norge (org.nr 927 869 187), so reverse charge is not offered.
- With input VAT, only fee parts where the provider states VAT get code `1`; ReAI computes the VAT from the
  gross fee, so check it against the stated VAT.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Svea settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.
- The review is unchanged: up to 31 Svea calls plus 1 ReAI call.

## Caveats

- Only Svea Checkout with Svea as payment facilitator; the Finnish Svea Payments (ex Maksuturva) product is
  not covered.
- Assumes `sveaPaidAmountIncludingWithholding` equals the bank payout; verify with a real report.
- Weekend dates are still requested because the docs do not say reports are banking days only.
- The docs state no signs for credits or fees and no formula linking rows, fees and the paid amount; the
  mapping above is checked per payout and a payout that does not add up cannot be booked. Not verified with a
  live report.

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Vouchers use `pairVoucherRows` (`web/worker/lib/voucher-rows.js`) and real VAT codes from `GET /api/vat-codes`; never VAT code 0 plus a manual 2700 line.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
