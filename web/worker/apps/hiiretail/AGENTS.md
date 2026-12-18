# Hii Retail General Ledger to ReAI

Route `/app/hiiretail/`. Docs pages: `web/content/{nb,en}/web-apps/hiiretail/index.md`.

Reads one store's (business unit's) General Ledger day from the Hii Retail cloud platform (Extenda Retail) and books
it as one balanced ReAI review voucher. Legacy Extenda Retail Suite and ex-Visma Retail back offices have no public
API and are not covered. ExtendaGO is a separate app (`apps/extendago`, GBAT10 file).

## Vendor docs

- General Ledger overview: https://developer.hiiretail.com/docs/general-ledger/concepts/
- Posting rules (signs, returns, tax): https://developer.hiiretail.com/docs/general-ledger/concepts/how-it-works
- Accounting rules (CCC): https://developer.hiiretail.com/docs/general-ledger/concepts/accounting-rules
- Journals and deltas: https://developer.hiiretail.com/docs/general-ledger/concepts/journals-and-deltas
- API and the tool: https://developer.hiiretail.com/docs/general-ledger/concepts/api
- OpenAPI: https://general-ledger-api.retailsvc.com/schemas/v1/openapi.json (reference page https://developer.hiiretail.com/api/general-ledger-api)
- OCMS (machine clients): https://developer.hiiretail.com/docs/ocms/public/, dynamic registration
  https://developer.hiiretail.com/docs/ocms/public/concepts/dynamic-client-registration, token
  https://developer.hiiretail.com/docs/ocms/public/concepts/oauth2-authentication, templates
  https://developer.hiiretail.com/docs/ocms/public/concepts/registration-templates
- IAM for tenants: https://developer.hiiretail.com/docs/identity-and-access-management/public/getting-started/GETTING_STARTED_USER
- No public changelog.

## API version

General Ledger API `v1` (`https://general-ledger-api.retailsvc.com/api/v1`, OpenAPI info version 1.0), the only version.

## Auth

OCMS client credentials. The tenant admin (tenant admin email from Extenda) or Extenda creates a local registration
template in the OCMS UI (`https://<tenant>.hiiretail.com/ocms/templates`) whose roles include
`gle.general-ledger.aggregations` and `gle.general-ledger.transactions`, then registers a client with
`POST https://ocms.retailsvc.com/v1/registration` (no UI; returns `clientId`, `clientSecret`). A client registered
without an auto approving software statement stays `Pending` until approved in OCMS. Token:
`POST https://auth.retailsvc.com/oauth2/token`, `Authorization: Basic base64(clientId:clientSecret)`,
form `grant_type=client_credentials&audience=https://hiiretail.com` (audience required). Bearer JWT valid 1 hour.
The tenant id is the `tid` claim in the base64url client id and is read from it when the field is blank.
Credentials are used for one fetch and never stored.

## Endpoints

- `GET /tenants/{tenantId}/business-units/{businessUnitId}/general-ledgers:aggregations?businessDate=YYYY-MM-DD`
  → `aggregatedAmounts[]` (`accountId`, `amountDebit`, `amountCredit`, both non negative, two decimals, store
  currency, "as calculated now"). Empty 202 is reported as "still preparing".
- `POST /tenants/{tenantId}/transactions:search?take=1&skip=0` with `{ businessDate, businessUnitIds: [bu], accountId }`
  once per account → `transactions[0].generalLedgerType` (SALE, RETURN, TAX, TENDER, ROUNDING, INCOME, EXPENSE,
  GIFTCARD) and `typeId` (tax group, tender, reason code). Used only to classify accounts and suggest VAT rates.

## Budget

Fetch: 1 token + 1 aggregation + 1 search per account, at most 30 accounts (otherwise an error) = at most 32.
Calculate: 0. Book: `GET /api/vat-codes`, `GET /api/vouchers` (1+ pages), `POST /api/manual-vouchers` = 3.
No rate limits are documented; 429 is surfaced.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/vat-codes`: codes 3/31/33 must be `output_vat`, `vat_inclusive`, matching rate, not reverse charge;
  5 and 6 must have rate 0 and not be input VAT.
- `GET /api/vouchers?startDate&endDate&includeReversed=true` duplicate check on `Hii Retail <bu> <date>`.
- `POST /api/manual-vouchers` with `reviewReason`, rows from `pairVoucherRows`, `currencyCode` = company currency.

## Accounting mapping

- Account ids are the retailer's own (CCC accounting rules). A four digit id is suggested as the ReAI account; the
  user can change every row. VAT rows need no ReAI account.
- Debits and credits are kept apart, as in Hii Retail (gross sales and gross returns).
- VAT accounts (glType TAX) must be given a rate (25, 15, 12). Their credit and debit are added to the sales accounts
  mapped to the same rate, split by sales amount per side (largest remainder), so each sales line is gross with the
  ReAI output code (3, 31, 33) and ReAI books the VAT. Never VAT code 0 plus a manual VAT line. The VAT must be
  within max(1.00, 0.2 %) of rate × net sales, else an error (wrong rate choice).
- Sales at 0 %: code 5 (zero rated) or 6 (outside VAT). Tenders, rounding, gift cards, paid in and paid out: code 0
  on the mapped account.
- Rate suggestions: from a number 25/15/12 in the tax group id or account id; sales take the rate of the tax
  account with the same tax group, or of the only tax account.

## Caveats

- Journals carry no currency; the company currency is used and the user confirms the store trades in it.
- Only ended days can be fetched (Oslo date). The aggregation includes not yet exported transactions; later delta
  journals for an already booked day are blocked by the duplicate check and must be booked as a correction.
- Paid in and paid out with VAT post their VAT to a tax account (`taxRate`, `taxAccountId`); if that account is also
  the sales VAT account the rate check can fail and the day must be booked manually.
- An account used for several generalLedgerTypes is classified by its first posting.
- `businessUnitIds` items are typed as arrays in the OpenAPI; the docs example sends strings, which is used here.
- Not verified against a live tenant; built from the docs and OpenAPI examples.
- Vendor contact: no public email; contact form https://www.extendaretail.com/contact-us/.

Last verified: 2026-11-28
