---
title: "Contracting Works & Accounting Integration"
seoTitle: "Contracting Works Invoices to ReAI | Free Integration"
description: "Fetch invoices from Contracting Works through the API and import them into ReAI with the invoice number, lines, VAT and customer. Free and open source."
summary: "Fetch the invoices Contracting Works issued in a month and import them into ReAI with the same number."
industry: operations
webAppUrl: /app/contracting/
sourcePath: web/worker/apps/contracting/
highlights:
  - "Reads invoices through the Contracting Works Client API with your integration user"
  - "Keeps the invoice number, lines and VAT rate from Contracting Works"
  - "Finds or creates the customer in ReAI and books the invoice"
---

## What moves into ReAI

The integration fetches the invoices that received an invoice number in Contracting Works in the month you choose. Each invoice is imported into ReAI with the same number and booked.

| From Contracting Works | In ReAI |
| --- | --- |
| Numbered invoice | Imported invoice with the Contracting Works number |
| Invoice line | Order line excluding VAT, with the VAT code for the rate |
| Customer or invoice recipient | Existing customer found by organization number or email, otherwise a new customer |
| Project and customer reference | Comment and reference on the invoice |

Text lines and sum lines are left out. Credit notes and invoices whose lines do not match the total stay in Contracting Works. Record them manually in ReAI. Match incoming payments against the bank in ReAI.

## Set up Contracting Works with ReAI

1. Ask the Contracting Works integration team for an integration user for your company. You get a subject ID and an API key.
2. The client ID is in the address when you are signed in to Contracting Works, after `/client/`.
3. Click **Open integration**, connect ReAI and choose the company.
4. Enter the client ID, subject ID, API key and month, and fetch the invoices.
5. Check the amounts and click **Import invoice** for each invoice.

The key is used only for these requests and is never stored.
