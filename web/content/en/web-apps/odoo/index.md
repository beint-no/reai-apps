---
title: "Odoo & Accounting Integration"
seoTitle: "Odoo Invoices to ReAI | Free Integration"
description: "Fetch posted customer invoices and credit notes from Odoo through the API and import them into ReAI with the Odoo number, lines, VAT and currency. Free and open source."
summary: "Fetch posted Odoo invoices and credit notes for a period and import them into ReAI with the Odoo number."
industry: operations
webAppUrl: /app/odoo/
sourcePath: web/worker/apps/odoo/
highlights:
  - "Reads invoices through the Odoo JSON-2 API with your API key"
  - "Keeps the invoice number, lines, VAT rate and currency from Odoo"
  - "Finds the customer by organization number or email, otherwise creates it"
---

## What moves into ReAI

The integration fetches posted customer invoices and credit notes with an invoice date in the period you choose. Each invoice is imported into ReAI with the same number as in Odoo and booked by ReAI. Use it when you sell in Odoo and keep the books in ReAI, or when you move from Odoo to ReAI.

| From Odoo | In ReAI |
| --- | --- |
| Customer invoice | Imported invoice with the Odoo number |
| Credit note | Imported credit note with a negative amount |
| Invoice line | Line excluding VAT, with the VAT code for the rate |
| Customer | Existing customer found by organization number or email, otherwise a new customer |
| Cash rounding | Rounding on the invoice |

Drafts, cancelled invoices, vendor bills and lines with several taxes stay in Odoo. Payments are not fetched; match them against the bank in ReAI. Apply credit notes to the original invoice in ReAI.

## Set up Odoo with ReAI

1. The integration needs Odoo 19 or later. On Odoo Online the external API is part of the Custom plan.
2. In Odoo, click your avatar in the top right corner and choose **My Preferences**.
3. Open the **Security** tab, click **Add API Key**, give the key a name and a duration, and copy the key.
4. Click **Open integration**, connect ReAI and choose the company.
5. Enter the Odoo address, for example https://mycompany.odoo.com, the database name if the server hosts several databases, the API key and the period.
6. Check the amounts and click **Import** for each invoice.

The user who owns the key needs read access to Invoicing in Odoo. The key is used only for these requests and is never stored.
