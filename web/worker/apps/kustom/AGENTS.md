# Kustom Settlements to ReAI

Route `/app/kustom/`. Docs pages: `web/content/{nb,en}/web-apps/kustom/index.md`.

Lists Kustom payouts created in one month and books each NET or GROSS payout in the company currency as one
balanced ReAI review voucher: bank, Kustom clearing account, fees.

## Vendor docs

- Settlements API overview: https://docs.kustom.co/api/settlements.md
- OpenAPI: https://docs.kustom.co/openapi/settlements.yaml (`version: 1.0.0-rc2`, server `https://api.kustom.co/settlements/v1`)
- Field meanings and the settlement formula: https://docs.kustom.co/finance/settlement-report-fields.md
- Reconciliation guide (paging, `K-Settlement-Status`): https://docs.kustom.co/finance.md
- Auth and environments: https://docs.kustom.co/api/authentication.md
- Agent index: https://docs.kustom.co/llms.txt (append `.md` to any docs path)
- Changelog: none published

## API version

Settlements API v1 (`/settlements/v1`), the only version. Kustom is the former Klarna Checkout (Kustom AB,
559463-5038, independent since 2024-10-01).

## Auth

Kustom Portal: Developers > API > Generate new (admin or super admin role). API username (Key ID,
`<MID>-<suffix>`) and API password (`kco_live_api_…`, `kco_test_api_…` for playground) as HTTP Basic. The
password prefix picks `https://api.kustom.co` or `https://api.playground.kustom.co`. Same credentials as every
other Kustom API. Never stored; the review form passes them on to the book form as hidden fields.

## Endpoints

- `GET /payouts?start_date&end_date&size=500&offset` (UTC date-times; window is the month in Europe/Oslo, from
  22:00Z the day before). Paged by `offset` until `pagination.total`, at most 10 pages. Kept when the Oslo day of
  `payout_date` is in the month.
- `GET /payouts/{payment_reference}` at booking (fresh totals; `K-Settlement-Status` header is shown in the
  review reason, its values are not documented).
- `GET /transactions?payment_reference&size=500&offset` only when the totals leave corrections (see mapping),
  at most 20 pages.

## Subrequests

- Page load: ReAI `GET /api/company-banks`, `GET /api/general-sub-accounts?accountNumber=1579` = 2.
- Review: 1 per 500 payouts (normally 1).
- Book: Kustom 1 (+ up to 20 transaction pages only with corrections), ReAI banks 1, subaccounts 1, voucher
  duplicate check 1+ (200 per page), voucher create 1. Normally 5.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/company-banks` (via `lib/reconcile.js` `loadActiveBanks`, company currency only)
- `GET /api/general-sub-accounts?accountNumber=1579`
- `GET /api/vouchers?startDate&endDate&voucherType=manual` duplicate check on `Kustom payout <payment_reference>`
  (reversed vouchers are excluded, so a reversed payout can be booked again)
- `POST /api/manual-vouchers` with `reviewReason`, `pairVoucherRows` postings, `companyBankId` on the bank
  posting and `subAccountId` on the clearing postings

## Accounting mapping

Amounts are integers in minor units (documented). Voucher date and posting date = Oslo day of `payout_date`.
Currency = payout `currency_code`; only payouts in the company currency are booked (the manual voucher needs a
company amount for foreign currency and Kustom gives no rate). All postings VAT code `0`.

| Total | Posting |
| --- | --- |
| `settlement_amount` | Debit selected bank |
| `sale_amount` | Credit 1579 clearing subaccount |
| `return_amount`, `reversal_amount` | Debit 1579 |
| `fee_amount` + `tax_amount` | Debit fee account (default 7770) |
| `fee_correction_amount` | Credit fee account |
| `charge_amount` / `credit_amount` | Debit / credit 1579 (flagged in the review reason) |
| `holdback_amount` / `release_amount` | Debit / credit 1579 (still owed by Kustom) |
| `repay_amount` / `deposit_amount` | Debit / credit 1579 (debt to Kustom) |
| corrections | 1579, the remainder of `settlement_amount` minus the documented formula |

Corrections have no total in the API. When the remainder is not zero, booking sums the payout's
`CREDITED_CORRECTION` / `CORRECTION_DISPUTE` / `CORRECTION` lines and refuses unless they explain it (signed or
absolute sum, since the sign of line amounts is not documented). `fee_refund_amount` (always zero) and
`tax_refund_amount` (already inside `fee_correction_amount`) are not used.

`GROSS_FEE` (fees collected by Kustom invoice) and `DEBT_STATEMENT` payouts are shown but not booked.

## Overlap with ReAI's built-in Kustom accounting

ReAI's WooCommerce checkout accounting (`PUT /api/woocommerce/orders/sync-settings`, `kustomCustomerAdvances`,
`GET /api/woocommerce/orders/{externalOrderId}/kustom-payment`) books each captured Kustom payment as a debit on a
tenant-owned 1579 clearing subaccount (against the invoice, or 2900 for advances). This app credits the same 1579
subaccount with the sales in each payout, so choose that subaccount and the clearing account nets to what Kustom
still owes. It never books revenue or output VAT. Revenue comes from invoices or the WooCommerce sync.

## Caveats

- Not verified against a live account; mapping follows the documented totals and formula.
- Kustom's fees are payment services; the VAT Kustom charges on them (`tax_amount`) is foreign VAT and is expensed
  with the fee. Check the payout PDF (VAT invoice) if the company is registered elsewhere.
- Payouts can still be pending or failed at the provider; the user confirms against the settlement report.
- Charges and credits (`detailed_type` such as debt moved to a debt statement, invoice credits) stay on 1579 for
  the accountant to reclassify.

## Vendor contact

support@kustom.co (https://www.kustom.co/contact, also named in the settlement report docs).

Last verified: 2026-11-28
