# Sharefox Rental Sales

Route `/app/sharefox/`. Docs pages: `web/content/{nb,en}/web-apps/sharefox/index.md`.

Sums booked Sharefox rental orders for a period by VAT rate and books one balanced review voucher (payment clearing against rental revenue). Orders paid by invoice (`Faktura`) are staged as ReAI orders to invoice instead.

## Vendor docs

- API reference (Redoc, spec embedded): https://api.mysharefox.com/docs
- API overview and access: https://help.sharefox.no/article/426-sharefox-api and https://sharefox.co/api/
- Accounting export rules: https://help.sharefox.no/article/307-accounting-file-general
- No public changelog.

## API version

`api-v2` (spec `1.0.0-alpha.0`, the only published version on 2026-11-28). Sharefox calls it beta, for selected partners and customers; endpoints may change.

## Auth

No API keys. The customer signs in as a Sharefox admin user: `POST https://api.mysharefox.com/api-v2/admin/login` `{ email, password }` with header `x-sharefox-admin-domain: <shop>.admin.mysharefox.com` returns `token`. Calls send `Authorization: Bearer <token>` plus the same domain header and `locale: en`. Password used once, never stored. Customers must confirm with Sharefox Support that API use is in their subscription.

## Endpoints

- `GET /admin/orders/?start=YYYY-MM-DD&end=YYYY-MM-DD`: no paging documented; one call returns the range. Fields used: `id`, `reference`, `bookTime`, `status`, `paymentMethodName`, `price`, `totalPriceExclVat` (strings), `isChangeOrder`, `isDeleted`.
- `GET /admin/orders/{orderId}` for Booked/Closed `Faktura` orders that are not change orders, at most 15 per fetch, 4 at a time: `customerInfo` (`firstName`, `lastName`, `address.email`, `isCompany`, `companyName`, `companyOrgNo`, `street`, `postcode`, `city`, `country`), `bookings[]` (`startTime`, `endTime`, `items[]` with `name`, `units`, `price`, `vat`, `vatRate`, `vatCode`, `isNonBillable`), `totalPrice`.

## Budget and limits

Fetch: 2 + up to 15 detail calls = 17 subrequests. Book: `GET /api/vouchers` (1+ pages), `GET /api/vat-codes`, `POST /api/manual-vouchers`. Stage invoice order: 3 to 6 ReAI calls. No rate limits documented.

## ReAI API

- `GET /api/vouchers?startDate=&endDate=&includeReversed=true` duplicate check on description `Sharefox rentals <from> to <to>`.
- `GET /api/vat-codes`: VAT inclusive output code per rate, preferring 3/31/33.
- `POST /api/manual-vouchers` with `reviewReason`, rows from `pairVoucherRows`.
- Invoice orders: `GET /api/orders?externalReference=sharefox-<id>&status=all` (duplicate check), `GET /api/vat-codes?usage=customer_invoice`, `GET /api/customers?organizationNumber=`/`?email=` (exact name only when neither exists), `POST /api/customers` when unmatched, `POST /api/orders` (company currency, `daysUntilDue` 14, issue and order date = book date).

## Mapping

Only status Booked or Closed. Orders paid by invoice (`Faktura`) are left out, as in Sharefox's own export. VAT rate derived from `price` versus `totalPriceExclVat` and snapped to 25/15/12; 0% or mixed rates are listed for manual booking. Per rate: debit clearing (default 1580, code 0) and credit revenue (default 3000, output code) with the gross amount, dated the last day of the period. Change orders are included so changes and cancellations net out.

Invoice orders: one order line per billable item, `itemName` = name plus rental period, net = `price - vat` (the docs example: price 649, vat 129.8, vatRate 0.25), unit price = net / `units` when exact, else quantity 1. VAT code: the item's `vatCode` when ReAI has it at the same rate, else the output code for the rate. Blocked (listed with the reason): change orders, items not adding up to `totalPrice` within 1 NOK (fees, consumables, discounts), item VAT not matching its rate, missing customer name, countries other than Norway, Sweden, Denmark and Finland.

## Caveats

Orders carry no currency field; the company currency is used. Whether `start`/`end` filter on book time or rental time is not documented, and whether `end` is inclusive. Duplicate check only matches the exact same period; overlapping periods are the customer's responsibility (confirm checkbox).

`additionalItems` has no documented shape and is not mapped; the total check blocks orders that use it. Sharefox may send invoices itself through an invoice provider (`/admin/invoices/{invoiceId}`, `igProviderId`); such customers should not invoice the staged orders again. Whether item `price` is per unit or per line is not stated; with `units` above 1 the total check catches a per-unit reading.

Last verified: 2026-11-28.
