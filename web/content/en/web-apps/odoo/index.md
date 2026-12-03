---
title: "Odoo & Accounting Integration"
seoTitle: "Odoo Invoices to ReAI | Free Integration"
description: "Import issued Norwegian Odoo invoices and credit notes into ReAI with their original PDFs, line amounts and VAT. Free and open source."
summary: "Book issued Odoo invoices and credit notes in ReAI with the original PDFs."
industry: operations
webAppUrl: /app/odoo/
sourcePath: web/worker/apps/odoo/
highlights:
  - "Uses the Odoo 20 JSON-2 API"
  - "Checks amounts and Norwegian VAT codes before booking"
  - "Stores the original Odoo PDF with the ReAI invoice"
---

## What moves into ReAI

Odoo issues the customer invoice or credit note. In ReAI you choose a date range, review the results and book each document. The import keeps the Odoo number, currency, net and VAT amounts, and original PDF. ReAI can keep the posted line totals when Odoo uses four decimals for the unit price. ReAI converts foreign-currency amounts using its own exchange rate for the invoice date.

The import covers one Norwegian Odoo company at a time. It uses Norwegian sales VAT codes and standard ReAI revenue accounts. Invoices with missing PDFs or unsupported tax combinations show a reason in the preview. Match payments and apply credit notes in ReAI. Handle purchase invoices and inventory in their own workflows.

## Set up Odoo with ReAI

1. Use Odoo 20 with Norwegian accounting configured. Odoo Online requires the Custom plan for external API access.
2. Use an Odoo user with read access to the company's invoices and their attachments. In **Preferences → Account Security → New API Key**, create a key and copy it.
3. Find the Norwegian company's numeric record ID in Odoo. Enable developer mode, open the company and choose **View Metadata** from the developer menu to see the ID.
4. Open the integration and connect to the matching ReAI company. Enter the Odoo site address, company ID, API key and invoice dates. Enter the database name when the site hosts multiple databases.
5. Verify the two company names and the amounts. Choose **Import and book** for each document.

The app uses the API key from the form during the current session. The integration has no schedule or stored Odoo connection.
