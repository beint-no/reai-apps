# Odoo Invoices to ReAI

Route `/app/odoo/`. Catalog pages: `web/content/{nb,en}/web-apps/odoo/index.md`.

## Scope

Manual import of posted Norwegian customer invoices and credit notes. Odoo remains the issuer. ReAI records the
invoice and its original PDF, and posts the voucher. Match payments and apply credit notes in ReAI. Keep vendor
bills, inventory, scheduled sync and other document types outside this app.

## Odoo contract

- [Odoo 20 External JSON-2 API](https://www.odoo.com/documentation/20.0/developer/reference/external_api.html)
- [Invoice model](https://github.com/odoo/odoo/blob/20.0/addons/account/models/account_move.py),
  [invoice lines](https://github.com/odoo/odoo/blob/20.0/addons/account/models/account_move_line.py),
  [binary response](https://github.com/odoo/odoo/blob/20.0/odoo/orm/fields_binary.py),
  and [Norwegian tax codes](https://github.com/odoo/odoo/blob/20.0/addons/l10n_no/data/template/account.tax-no.csv)

Use Odoo 20 with Norwegian accounting (`l10n_no`). On Odoo Online, the external API requires the Custom plan.
Use a dedicated Odoo reader with access to invoices, taxes, customers and invoice attachments. Generate its key
under Preferences → Account Security → New API Key. Cloudflare Workers calls public HTTPS without redirects
and sends bearer auth and the optional `X-Odoo-Database` header. The Odoo key stays in the password field during
the preview and accompanies each action. It is never returned by the Worker or persisted. Standard Odoo ACLs and
company record rules apply.

All Odoo calls are `POST /json/2/<model>/search_read`. Pass the selected company in `allowed_company_ids`.
Filter moves to the same company explicitly and require its fiscal country to be Norway.

1. `account.move` lists posted `out_invoice` and `out_refund` moves ordered by invoice date and ID. Cap the date
   range to 200 results. At import, re-read the selected move with its preview `write_date`.
2. `account.move.line` reads product and rounding lines in sequence. Cap the request at 5,000 lines and each
   invoice at 1,000 lines. Compare net, VAT and total against the move.
3. `res.partner` reads commercial partners. The Norwegian organization number comes from `vat` when available.
4. `account.tax` reads the actual Norwegian standard tax code `l10n_no_standard_code`, including inactive taxes.
   Codes 3/31/33 use revenue account 3000, code 5 uses 3100, code 6 uses 3200, and code 52 uses 3105.
   Untaxed lines use code 0 and account 3200 only when the ReAI tenant has no output VAT codes. Reject complex or
   unmapped VAT, and cash rounding that alters VAT. Never classify an export from the customer's country alone.
5. `ir.attachment` reads `raw.content` from the invoice's linked `invoice_pdf_report_file` PDF. The maximum
   size is 10 MiB. When the PDF is missing, finish issuing the document in Odoo and fetch the list again.

## ReAI contract and recovery

[Management API](https://app.reai.no/agentsapi/public). The preview shows both companies and its buttons are
bound to the ReAI tenant that was selected when it was fetched.

- `GET /api/orders` looks up the stable external reference. If an earlier import stopped after creating its
  order, reuse that order. If it has an invoice, return that invoice. Keep using the same database name or
  hostname for a source. ReAI enforces unique order references, source invoice identities and invoice numbers.
- `GET /api/vat-codes?usage=customer_invoice` validates the selected tenant's VAT codes and rates. Read the
  original PDF before creating a customer or an order.
- `GET /api/customers` matches by Norwegian organization number or email, or exact name when neither is
  available. `POST /api/customers` creates a missing customer. `POST /api/orders` creates the source order.
- `POST /api/invoices/import` uses `accounting=book`, `snapshotLines`, and `originalPdf`. Snapshot net and tax
  amounts are authoritative at two decimals. ReAI stores the document atomically with the invoice and leaves
  reminders disabled. ReAI converts foreign-currency amounts at its own rate on the issue date.

The Worker has no database, job scheduler or stored Odoo connection. ReAI is the record of import. Verify
changes with `npm --prefix web test` and `tools/web/build.py --offline`.

Last verified: 2026-12-03
