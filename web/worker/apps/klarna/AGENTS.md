# Klarna Reconcile

Route `/app/klarna/`. Docs pages: `web/content/{nb,en}/web-apps/klarna/index.md`.

Lists Klarna payouts for a month, matches them against pending ReAI bank transactions with a CSV export,
and optionally books each settlement as a review voucher.

## Vendor API

- Reference (Settlements API, Swagger 2.0, info.version `1.0.0-rc2`, basePath `/settlements/v1`):
  https://docs.klarna.com/acquirer/klarna/api/settlements/
- Authentication: https://docs.klarna.com/api/authentication/
- Settlement reports (field meanings and the `total_settlement_amount` formula):
  https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/
- Newer platform (not used, see caveats): Klarna Management API `GET /v2/settlements` on
  `api-global.klarna.com`, https://docs.klarna.com/acquirer/klarna-network/api/klarna-management-api/

Version: Settlements API v1 is the version documented for Klarna direct merchants under
`/acquirer/klarna/`. No deprecation or sunset notice found on 2026-11-28 (the portal lists it under
its "legacy" spec label, but there is no replacement for these merchants and no removal date).

Auth: the merchant creates a live API key (`klarna_live_api_…`) in the Klarna Partner Portal or gets one
from Klarna merchant support. Sent as `Authorization: Basic <API key>` (documented format, not base64
of user:password). Host `api.klarna.com` (Europe).

## Endpoints

`GET /settlements/v1/payouts` with `start_date` and `end_date` (full date-time, Klarna recommends an
explicit end time), `currency_code` (company currency, server side), `size=500` (documented maximum),
`offset`. Reads `payouts[].payment_reference`, `payout_date`, `currency_code`,
`merchant_settlement_type` and all `totals` fields (integer minor units, positive magnitudes),
`pagination.total`.

The month is converted to Europe/Oslo bounds (for October: `2026-09-30T22:00:00Z` to
`2026-10-31T22:59:59Z`) and payout dates are shown as Oslo days.

## Paging, limits, budget

Offset paging stops when a page is shorter than 500 or `pagination.total` is reached; at most 10 pages.
Rate limits are not published for this API; `429` gives a clear retry message. One review costs one
Klarna request (more only beyond 500 payouts a month) plus one ReAI request; page load costs one.

## ReAI API

- `GET /api/company-banks` (page load, via `lib/reconcile.js`).
- `GET /api/bank-reconciliations/{bankAccountId}?month=YYYY-MM&include=pending_transactions`.

## Accounting

Matching (shared helper): same currency, exact amount, within 8 days, by `payment_reference` in the bank
text or a unique amount.

Settlement parts from `totals`, following the documented formula `total_settlement_amount = sale +
commission + credit + release + fee_correction + fee_refund - return - reversal - fee - tax -
commission_reversal - charge - repay - holdback`:

- Customer payments `sale_amount`; refunds `return_amount`; chargebacks `reversal_amount` (disputes).
- Fees `fee_amount + tax_amount - fee_correction_amount - fee_refund_amount - tax_refund_amount`
  (`tax_amount` is VAT on Klarna fees and shown as stated VAT).
- Other: commissions, credits, charges. Balance at Klarna: holdback, release, `repay_amount` and
  `deposit_amount` (a settlement floored at zero raises the debt by the deposit).
- `GROSS_FEE` (fee invoice) and `DEBT_STATEMENT` rows are not payouts and are skipped. `GROSS` payouts have
  no fees (Klarna invoices them).

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/klarna/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Klarna on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: VAT code `0` by default (payment services are VAT exempt). The user can choose `86` (reverse charge on services bought from abroad) when the provider's invoices say so, and `1` (25 % input VAT included) when Klarna (`tax_amount`) states VAT on the fees.
- With input VAT, only fee parts where the provider states VAT get code `1`; ReAI computes the VAT from the
  gross fee, so check it against the stated VAT.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Klarna settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.
- Subrequests per review stay 1 Klarna call plus 1 ReAI call; the voucher uses the totals already fetched.

## Caveats

- Merchants onboarded on the newer Klarna Network platform get settlements from the Management API
  (`/v2/settlements`, max 30 day window, payout reference only via a per settlement payout status
  call). Not implemented; v1 keys from those accounts may be rejected.
- Only live keys and the European host are supported.
- `tax_refund_amount` and `deposit_amount` are not in the documented formula; they are included and a
  settlement that still does not add up cannot be booked.
- Klarna's contracting entity for merchants is not named in the settlement docs (Klarna Bank AB, Sweden, is
  the consumer lender). Fee VAT treatment stays with the user.

Last verified: 2026-11-28.
