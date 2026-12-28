# Vipps Reconcile

Route `/app/vipps/`. Docs pages: `web/content/{nb,en}/web-apps/vipps/index.md`.

Lists Vipps MobilePay scheduled payouts for one month via ReAI's accounting partner keys and matches
them against pending ReAI bank transactions; exports a CSV and optionally books each payout as a
review voucher.

## Vendor docs

- Reference (OpenAPI): https://developer.vippsmobilepay.com/redocusaurus/report-swagger-id.yaml (rendered at https://developer.vippsmobilepay.com/api/report)
- Access & granting accounting partners: https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/overview/#give-access-to-an-accounting-partner
- Guide (ledgers, paging, per-payout reports): https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/fetching-report-data/
- Entry types: https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/entry-types/
- Settlement process (payouts cover complete ledger dates): https://developer.vippsmobilepay.com/docs/APIs/report-api/api-guide/settlement-process/
- Auth (Specialized authentication / accounting keys): https://developer.vippsmobilepay.com/docs/APIs/report-api/report-api-quick-start/ and https://developer.vippsmobilepay.com/docs/APIs/access-token-api/
- FAQ: https://developer.vippsmobilepay.com/docs/APIs/report-api/report-api-faq/
- Changelog: https://developer.vippsmobilepay.com/docs/APIs/report-api/CHANGELOG/

## API

- Version: Report API `report/v2`, `settlement/v1/ledgers`, and specialized auth `POST /miami/v1/token`.
  Production only (`https://api.vipps.no`); Vipps MobilePay has no Report API test environment.
- Auth (accounting partner keys): ReAI holds partner-level `VIPPS_ACCOUNTING_CLIENT_ID` and
  `VIPPS_ACCOUNTING_CLIENT_SECRET` as Worker secrets on `apps-reai-no`. `POST /miami/v1/token` with
  `Authorization: Basic base64(client_id:client_secret)` and `grant_type=client_credentials` returns a
  15-minute Bearer JWT (`expires_in: 900`). Later calls send `Authorization: Bearer` and
  `Vipps-System-*` headers only — accounting partners must NOT send `Ocp-Apim-Subscription-Key` or
  `Merchant-Serial-Number`, and per Vipps rules must not ask merchants for their own sales unit keys.
- Merchant access: merchants grant **ReAI** access in `portal.vippsmobilepay.com` → **Reports** →
  **Accounting partners** → **Edit partner access**. Works for both ePayment/Recurring (`api:<msn>`)
  and Vippsnummer / MobilePay-nummer (`NO:<number>`, `DK:<number>`, `FI:<number>`) sales units.
- `GET /settlement/v1/ledgers` (optional `?settlesForRecipientHandles=<handle>`, cursor paging with no
  other params on cursor pages, empty cursor ends). Returns ledgers with `owner` (`business:NO:ORG`,
  `business:DK:CVR`, or `business:FI:Y-tunnus`), `payoutBankAccount` (`BBAN:NO`), `salesUnits` and
  `settlesForRecipientHandles`.
- Tenant isolation: because the Worker holds partner-wide accounting keys, every ledger returned by
  `GET /settlement/v1/ledgers` is strictly filtered against the connected ReAI company's organization
  number (and Norwegian Brreg sub-entities) from `GET /api/company-settings`. Never call
  `/report/v2/ledgers/{ledgerId}/...` with an unverified `ledgerId`; always resolve and re-verify
  ownership on every review request.
- `GET /report/v2/ledgers/{ledgerId}/funds/dates/{ledgerDate}` once per ledger date of the month up to
  today in Europe/Oslo, following `cursor` while `hasMore`. There is no date range parameter; the feed
  endpoint has no start date. Six dates run in parallel.
- `payout-scheduled` entries (last entry of a ledger date when a payout is made) become payouts:
  `amount` is negative minor units, `pspReference` is `<ledgerId>-<payoutNumber>`, `reference` is the
  bank transfer text (in Norway: `Utb. <Recipient> Vippsnr <PayoutNumber>`). `tryLater: true` marks an
  open date and is shown as a note.
- `404` means no access to the ledger (or no ledger) and is reported, not skipped. `429` is reported.
  No rate limit is documented. Page size defaults to 1000 entries.

## Subrequests per action

- Page load (anonymous): 0.
- Page load / Refresh (connected): 2 ReAI calls (`/api/company-banks`, `/api/company-settings`) +
  0–1 token call (cached per Worker isolate up to 14 min) + 1–10 ledger list pages.
- Review: 1 ReAI `/api/company-settings` + 0–1 ReAI `/api/bank-reconciliations/{id}` + 0–1 token +
  1 ledger verification call (via `settlesForRecipientHandles` when a sales unit is selected or entered) +
  one funds call per ledger date (up to 31) + extra pages, so about 35 for a full month. Provider calls
  are capped at 45; above that the review stops with a message.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/company-settings` (verified company organization number, country code and Norwegian sub-entities)
- `GET /api/company-banks` (active banks in company currency; `bban` used to preselect matching payout bank)
- `GET /api/bank-reconciliations/{bankAccountId}?month&include=pending_transactions`

## Settlement mapping

A payout covers one or more complete ledger dates and its `payout-scheduled` entry is the last entry of its
date, so the funds entries since the previous payout make it up. Per payout: the first entry's
`balanceBefore` (balance at Vipps before), `capture` as customer payments, `refund` as refunds,
`fees-retained` as fees (net settlement; gross-settlement merchants have no fee entries because the fees are
invoiced), `retained-disputed-capture`/`returned-disputed-capture` as chargebacks, other entry types (`top-up`,
`correction`, `credit-note`, unknown) as other, and the payout's `balanceAfter` (rolling reserve, negative
carry-over) as balance kept at Vipps. This closes `balanceBefore + entries + payout = balanceAfter`. Id is the
payout `pspReference` (`<ledgerId>-<payoutNumber>`); reference is the bank transfer `reference` (falling back
to `pspReference`); date the `ledgerDate`.

## Settlement voucher

Shared helper `web/worker/lib/settlement-voucher.js`. `POST /app/vipps/settlement-voucher` books the ticked
settlements from the review, at most 25 per action, as one review voucher each (`reviewReason` set), dated the
payout's Europe/Oslo day. A settlement is bookable only when its parts add up exactly to the payout and it is in
the company currency; the others are listed with the difference.

- Net payout on the ReAI bank account chosen in the review (`companyBankId`). Customer payments, refunds and
  balances held at Vipps on the clearing account (default `1580`). Fees on the fee account (default `7770`).
  Chargebacks and other adjustments on the adjustments account (default: the clearing account).
- Fee VAT: always VAT code `0`. Vipps MobilePay AS is Norwegian and the Report API has no fee VAT field.
- Rows are paired with `pairVoucherRows` (one posting date per voucher).
- Duplicate check: `GET /api/vouchers?startDate&endDate&voucherType=manual` over the selected dates, on the
  description marker `Vipps settlement <id>`. Reversed vouchers are excluded, so a reversed settlement can be
  booked again.
- ReAI calls: `GET /api/company-banks`, `GET /api/chart-of-accounts/accounts` (all accounts in one call, type
  and `restrictedToSystemUsage` checked), `GET /api/vat-codes` (only for code 86 or 1), `GET /api/vouchers`
  (1 page per 200) and one `POST /api/manual-vouchers` per settlement: 4 + n subrequests, at most 38.

## Caveats

- Report API is production-only (no Vipps test environment); test read-only against a real merchant that
  granted ReAI accounting partner access in `portal.vippsmobilepay.com`.
- Only payouts in the ReAI company currency are listed; others are counted as excluded.
- Ledger dates follow the merchant's cutoff (normally midnight local time), not UTC.
- Merchants with more than 1000 entries on many days hit the call cap; Vipps can raise the page size per ledger.
- A payout early in the month can include ledger dates from the previous month; their entries are in the
  "balance at Vipps before" line, not itemized.
- `payout-scheduled` is not a confirmation that the payout reached the bank; match the bank line before approving.
- When ReAI's accounting partner list grows beyond 10 pages, merchants can pass their Vippsnummer or MSN in
  the optional sales unit override field for a direct 1-call lookup (still verified against their ReAI org number).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Never allow a connected ReAI company to read a Vipps ledger whose `owner` does not match its verified ReAI organization number.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-12-28.
