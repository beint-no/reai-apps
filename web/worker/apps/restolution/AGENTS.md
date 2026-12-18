# Restolution Daily Sales Accounting

Route `/app/restolution/`. Docs pages: `web/content/{nb,en}/web-apps/restolution/index.md`.

Books one sale date of Restolution bookkeeping rows (the back office's own account mapping) as one balanced
ReAI review voucher: payments debit, sales credit gross with ReAI output VAT codes, inpayments credit.

## Vendor docs

- JSON API protocol (Angular page, read it in a browser): https://web.restolution.fi/help/apidocs
  (sections "Basic access authentication", "Bookkeeping Row", "getBookkeepingRows").
- Linked from https://www.restolution.eu/no ("For utviklere").
- No changelog or version number published.

## API version

Restolution JSON API (unversioned), single endpoint `POST https://jsonapi.restolution.fi/resto/api`. The method is
named in the request JSON.

## Auth

Restolution support (support@restolution.no) issues a JSON API key and secret; one key can cover several
Restolution clients. There is no self-service key page for restaurants (key administration is under the
Restolution staff admin). Basic access authentication: `Authorization: Basic base64(apiKey:secret)`, form field
`request` holds the plain JSON (no apiKey field, no Base64 of the request). Never stored.

## Endpoint

- `getBookkeepingRows` with `receiptTimeFromDate = <date>T00:00:00`, `receiptTimeUntilDate = <date+1>T12:00:00`
  (local time, covers the night after the date), `reconciliatedDatesOnly` (checkbox, default on),
  `includeStorageData=false`, `excludeSalesData=false`, optional `costCentreCodes`. Rows are kept when
  `saleDate` equals the chosen date. Explicit receipt dates are always sent, so the "since last call" cursor is not
  used.
- Row fields used: `saleDate`, `costCentreCode`, `accountCode`, `code`, `amount`, `netAmount`, `vatAmount`
  (all cents), `vatCode` (shown in errors only).
- Response envelope `{ success, message, statusCode, response: { bookkeepingRows } }`; `success:false` shows
  `message`.

## Budget

Fetch: 1 Restolution call (aggregated rows, no paging documented). Book: `GET /api/vat-codes`,
`GET /api/vouchers` (1 page normally), `POST /api/manual-vouchers` = 3.

## ReAI API

Contract: https://app.reai.no/agentsapi/public.

- `GET /api/vat-codes`: codes 3, 31, 33 must be non reverse charge output codes with `amountBasis` `vat_inclusive`
  and the matching rate; 5 must have rate 0.
- `GET /api/vouchers?startDate&endDate&includeReversed=true`: duplicate check on the description prefix
  `Restolution <date> [<cost centres>|all]`; any overlap in cost centres (or "all") blocks booking.
- `POST /api/manual-vouchers` with `reviewReason`, postings from `pairVoucherRows`, `currencyCode` = company
  currency (rows carry no currency).

## Accounting mapping

- Account = `accountCode` from Restolution's bookkeeping settings (4 to 6 digits; ReAI rejects unknown accounts).
- Amount = `amount` (documented: sales negative, payments positive, inpayments negative, VAT included).
- VAT rate = `vatAmount / netAmount` rounded to the nearest of 25, 15, 12 % (within 0.5 points). Rows with VAT
  post gross with ReAI codes 3, 31, 33 so ReAI splits base and VAT (net and VAT are not posted separately because
  manual vouchers take the gross amount for vat_inclusive codes). Zero VAT on 3xxx accounts uses code 5 (zero
  rated sales); zero VAT elsewhere (tenders, inpayments, gift cards) uses code 0.
- Lines grouped by account, VAT code and cost centre; cost centre shown in the description (ReAI departments need
  ids). The day must balance to 0.00 or nothing is booked.

## Caveats

- Not verified against a live account. The vendor's own sample response (2015, Finnish 14 %) shows positive sales
  amounts, contrary to the field description; a day with that sign convention does not balance and is refused.
- ReAI's VAT split can differ by an øre from Restolution's `vatAmount`; the preview shows both.
- Storage changes (`includeStorageData`, monthly storage value) are not booked.
- Non Norwegian VAT rates are refused.

## Vendor contact

support@restolution.no (https://www.restolution.eu/no/kontakt). Sales line also listed there; no developer address.

Last verified: 2026-11-28
