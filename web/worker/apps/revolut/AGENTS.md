# Revolut Business Card Expenses

Route `/app/revolut/`. Docs pages: `web/content/{nb,en}/web-apps/revolut/index.md`.

Fetches completed NOK card payments, card refunds and fees for a period, prefills input VAT and accounts from Revolut expense data where the team entered it, lets the user set an expense account and an optional VAT code per line, and creates one ReAI review voucher against the Revolut bank account.

## Vendor API

- Reference: https://developer.revolut.com/docs/api/business#tag-transactions and https://developer.revolut.com/docs/api/business#tag-expenses
- OpenAPI (released continuously, last spec release 2026-11-26): https://github.com/revolut-engineering/revolut-openapi/blob/master/yaml/business.yaml
- Create an API key: https://developer.revolut.com/docs/guides/api-console/create-key
- Signing: https://developer.revolut.com/docs/guides/api-console/make-a-request and https://developer.revolut.com/docs/guides/api-console/signing-requirements
- Guides: https://developer.revolut.com/docs/guides/manage-accounts/accounts-and-transactions/retrieve-transactions and https://developer.revolut.com/docs/guides/manage-accounts/accounts-and-transactions/retrieve-expenses (the guide pages refuse automated fetches; the OpenAPI spec is the source used)

API version: Business API 1.0 (`https://b2b.revolut.com/api/1.0`), the current and only version. Auth is API keys from the API Console; the older OAuth access token method is marked deprecated in the spec and is not used.

Auth: API key with permission Accounts → Transactions → Read (`transactions:read`) and, optionally, Expenses → Expenses → Read (`expenses:read`), header `Authorization: Bearer <key>`. If the key has signing enabled, `Revolut-Api-Timestamp` (ms) and `Revolut-Api-Signature` = base64 Ed25519 over timestamp + `GET` + path from `/api` + URL-encoded query without `?` (no body), using the console's `private.pem`.

Endpoints:

- `GET /transactions?from=<day before>T22:00:00Z&to=<day after>T00:00:00Z&count=1000&state=completed`. Newest first by `created_at`; the next page uses the last `created_at` as `to` (exclusive). Fields: `id, type, state, created_at, completed_at, related_transaction_id, merchant.name, legs[].amount, fee, currency, description`.
- `GET /expenses?from=&to=&count=500` (maximum 500), one sweep over `expense_date` (for completed transactions this is `completed_at`) from the earliest to the latest `completed_at` of the NOK transactions found, padded one day each side. Newest first; the next page uses the last `expense_date` as `to`. Stops early once every wanted `transaction_id` is matched. Fields: `transaction_id, state, splits[].amount, splits[].category.code/name, splits[].tax_rate.percentage`. Not available in Sandbox. 403 (code 9002, Expenses API disabled, or missing scope) and 422 (code 3470, Expenses feature off) do not stop the import: the preview says why and VAT is chosen manually.

## Subrequests per action

- Fetch: ceil(n/1000) transaction pages (at most 10, more is an error asking for a shorter period) + ceil(m/500) expense pages (at most 10, then the rest is left unprefilled with a note) + 1 ReAI `GET /api/vat-codes` when connected. Normally 3, at most 21.
- Book: 3 ReAI requests (duplicate check, `GET /api/vat-codes`, create), more only if the duplicate check pages past 200 vouchers on the last date.
- Sample: 1 (`GET /api/vat-codes`) when connected, otherwise 0. No rate limit is published.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/vat-codes` (selector options: `vatType` `input_vat`, `amountBasis` `vat_inclusive`, not `reverseCharge`, rate above 0; validated again on book)
- `GET /api/vouchers?startDate=&endDate=&includeReversed=true` (duplicate check by description marker)
- `POST /api/manual-vouchers` (review voucher with `reviewReason`)

## Mapping

`card_payment` leg amount → debit the line's expense account; `card_refund` → credit it; leg `fee` and `fee` transactions → `7770`; counter posting on the Revolut bank account (default `1925`) with VAT code 0. Each line is its own row pair via `pairVoucherRows`. Amounts are in minor units, NOK only; other currencies are counted and skipped. Each transaction is dated by the Europe/Oslo day of `created_at` (the field the API filters on), so consecutive periods neither overlap nor leave gaps.

VAT per line, optional:

- An expense matches its transaction by `transaction_id`. A refund has no expense; it uses the expense of `related_transaction_id` when that payment is in the same fetch.
- One rate and one category across the splits: one line with that rate; `category.code` is the account when it is four digits, otherwise the default expense account.
- Splits with different rates or categories, all in NOK and adding up to the leg amount: one line per split. Otherwise one line with no VAT and a hint.
- `tax_rate.percentage` above 0 → the first ReAI input VAT code with the same rate (vat_inclusive, so ReAI separates base and VAT); 0 or missing → none (code 0). No matching ReAI code → none, with a hint.
- Expenses in state `rejected`, `refund_requested`, `refunded` or `reverted` are not prefilled. Other states, such as `awaiting_review`, are prefilled and the state is shown in the hint.
- The user can change every account and VAT code. Revolut fee legs default to no VAT. A refund posts with its own line's code, so a vat_inclusive code reverses the input VAT.

## Caveats

- Reverse charge (`taxable_base`) codes are not offered; set them in ReAI when attaching the receipt.
- The preview needs a ReAI connection to list VAT codes; without one the selectors are disabled and booking is hidden.
- `category.code` is whatever the team set up in Revolut accounting categories; only four digit codes are used as accounts.
- Non-NOK legs are skipped because the API gives no NOK amount; `bill_amount` could be used when `bill_currency` is NOK.
- Transactions or expenses sharing the exact timestamp at a page boundary could be skipped (theoretical).
- The duplicate marker is month, line count and total; booking an overlapping period with different lines is not detected, and splitting changes the line count.

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Vouchers use `pairVoucherRows` (`web/worker/lib/voucher-rows.js`) and real VAT codes from `GET /api/vat-codes`; never VAT code 0 plus a manual 2700 line.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28.
