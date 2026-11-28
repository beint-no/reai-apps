# Odoo Invoices to ReAI

Route `/app/odoo/`. Docs pages: `web/content/{nb,en}/web-apps/odoo/index.md`.

Purpose: read posted Odoo customer invoices and credit notes for an invoice-date period and import each one into
ReAI with its Odoo number (ReAI order plus `POST /api/invoices/import`, accounting `book`). For companies that sell
in Odoo (Sales, POS invoices, eCommerce) with ReAI as the ledger, or that move from Odoo to ReAI.

## Vendor docs

- External JSON-2 API (19.0): https://www.odoo.com/documentation/19.0/developer/reference/external_api.html
  (same content on saas-19.1 to saas-19.4 and master)
- Model fields (19.0 source): https://github.com/odoo/odoo/blob/19.0/addons/account/models/account_move.py,
  `account_move_line.py`, `account_tax.py`, https://github.com/odoo/odoo/blob/19.0/odoo/addons/base/models/res_partner.py
- Per-database model reference: `https://<database>/doc`
- Plans (External API only on Custom): https://www.odoo.com/pricing-plan

## API version

JSON-2 (`POST /json/2/<model>/<method>`), new in Odoo 19.0 and the current recommended API. XML-RPC and JSON-RPC
(`/xmlrpc`, `/xmlrpc/2`, `/jsonrpc`) are deprecated and scheduled for removal in Odoo 22 (fall 2028) and Odoo Online
21.1 (winter 2027), so they are not used. Odoo 18 and older have no JSON-2 and are not supported (404 explains this).

## Auth

The user clicks the avatar, My Preferences, Security tab, API Keys, Add API Key (description and duration, at most
three months). Header `Authorization: bearer <key>`; `X-Odoo-Database` is sent when the user fills in the database
(needed on servers hosting several databases). The address must be a public https host (`assertPublicHttpsUrl`).
Access follows the user's Odoo rights: read access to Invoicing is needed. On Odoo Online the external API requires
the Custom plan (not One App Free or Standard); Odoo.sh and on-premise databases have it. The key is never stored;
it round-trips in a hidden form field to the import action, as in the other apps.

## Endpoints (all `search_read`, named parameters `domain`, `fields`, `order`, `limit`, `context`)

- `account.move`: `move_type in (out_invoice, out_refund)`, `state = posted`, `invoice_date` in the period (or
  `id =` for one import), order `invoice_date asc, id asc`, limit 201 (more than 200 is an error asking for a
  shorter period). Fields: `name, move_type, invoice_date, invoice_date_due, commercial_partner_id, currency_id,
  amount_untaxed, amount_tax, amount_total, payment_reference, payment_state`.
- `account.move.line`: `move_id in <ids>`, `display_type in (product, rounding)`, limit 5001. Fields:
  `move_id, display_type, name, quantity, discount, price_subtotal, price_total, tax_ids`.
- `account.tax`: `id in <tax ids>` (`active_test: false`). Fields: `name, amount, amount_type, type_tax_use`.
- `res.partner`: `id in <commercial partner ids>` (`active_test: false`). Fields: `name, vat, company_registry,
  email, street, street2, zip, city, country_code, is_company`.

Many2one values are read as `[id, display_name]`; the currency code is the `res.currency` display name.

## Subrequests per action

- Fetch: Odoo 4 (moves, then lines and partners in parallel, then taxes).
- Import one: Odoo 4 (re-read of that invoice), ReAI order duplicate check 1, VAT codes 1, customer lookup 1 to 3,
  customer create 0 or 1, order create 1 (or order read 1 on retry), invoice import 1. At most 12.

## ReAI API

Contract: https://app.reai.no/openapi/public.

- `GET /api/orders?externalReference=odoo:<instance>:<move id>&status=all` duplicate check; an order with an
  invoice is reported as already imported, an order without one is retried via `GET /api/orders/{id}`.
- `GET /api/vat-codes?usage=customer_invoice`
- `GET /api/customers` (organizationNumber, email, name), `POST /api/customers`
- `POST /api/orders` (customerId, currencyCode, daysUntilDue, issueDate, orderDate, externalReference, comment, orderLines)
- `POST /api/invoices/import` (source `odoo`, sourceInstance database name or host, externalId move id, number Odoo
  `name`, issueDate, dueDate for invoices only, accounting `book`, orderId, optional `lines` overrides,
  `payableRoundingAmount`, `paymentReference`)

## Mapping

- One ReAI order line per Odoo product line: itemName is the first line of the label; quantity, unit price
  excluding VAT (price_subtotal divided by quantity and discount) and whole-number discount when they reproduce
  price_subtotal exactly, otherwise quantity 1 at price_subtotal with quantity and discount in the name.
- Line VAT = price_total − price_subtotal. VAT is checked against the tax rate (2 øre tolerance). When Odoo rounds VAT
  per invoice, a difference up to one øre per line goes to the line with the most VAT. Where ReAI's own line
  calculation differs, Odoo's net and VAT are sent as `lines` overrides by order line id.
- VAT code by rate: 25/15/12 % output codes 3/31/33 (then any output code with the rate); 0 % tax to code 5,
  0 % for a customer outside Norway to 52, no tax to 6 (each falling back by vatType).
- Credit notes (`out_refund`) become negative orders and are imported without due date; apply them to the original
  invoice in ReAI. Cash rounding lines become `payableRoundingAmount` (must be under one currency unit).
- Currency from the invoice; ReAI books foreign currency at its own rate on the issue date.
- Customer: commercial partner, matched by Norwegian organization number (company_registry or vat), email, then exact
  name; otherwise created (private when not a company and without organization number), country from country_code.

## Left in Odoo (shown with the reason, not imported)

Draft and cancelled invoices, vendor bills, lines with several taxes, group or fixed taxes, purchase taxes, VAT that
does not match the rate, lines that do not add up to the invoice totals, invoices without number, dates or currency.

## Caveats

- Not verified against a live database; fields follow the 19.0 source and the documented JSON-2 request format.
- Payments are not imported; paid invoices are open in ReAI until the bank payment is matched there.
- Only invoices of the API user's current company are returned (Odoo default company context).
- Accepting `lines` overrides on an existing order is inferred from the import schema, not documented with an example.
- Revenue accounts come from ReAI's VAT code defaults, not from the Odoo accounts.

## Vendor contact

info@odoo.com (https://www.odoo.com/contactus). Norwegian branch ODOO SA NUF (937088884, Oslo).

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Update this file when the API version, endpoints or caveats change.

Last verified: 2026-11-28
