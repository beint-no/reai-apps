---
title: "Telaris & Accounting Integration"
seoTitle: "Telaris Invoices to ReAI | Free Integration"
description: "Fetch invoices and credit notes from Telaris through the API and import them into ReAI with the invoice number, lines, VAT and original PDF. Free and open source."
summary: "Fetch Telaris invoices and credit notes and import them into ReAI with their Telaris number."
industry: operations
webAppUrl: /app/telaris/
sourcePath: web/worker/apps/telaris/
highlights:
  - "Reads invoices and credit notes through Telaris API v3"
  - "Keeps the invoice number, KID, lines, currency and VAT from Telaris"
  - "Finds the ReAI customer by organization number or email, otherwise creates it"
---

## What moves into ReAI

The integration fetches the Telaris invoices and credit notes for the dates you choose. Each one is imported into ReAI with the same number and booked, with the original Telaris PDF attached.

| From Telaris | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the Telaris number and KID |
| Credit note | Imported credit note with a negative amount |
| Invoice line | Order line excluding VAT, with the VAT code for the rate |
| Customer | Existing customer found by organization number or email, otherwise a new customer |

Invoices that Telaris has already sent to an accounting system stay in Telaris to avoid booking them twice. So do written off invoices and invoices whose lines do not match the total. Payments are not fetched; reconcile them against the bank in ReAI.

## Set up Telaris with ReAI

1. A Telaris administrator creates an API user under **Admin** and **Users** with the scopes `finance.invoice.read` and `customer.read`, and gives you its public key (sk_prod_…).
2. Log in at api.telaris.no, choose **Add new API connection**, paste the public key and copy the private key (pk_prod_…).
3. Click **Open integration**, connect ReAI and choose the company.
4. Paste the private key, choose the dates and fetch the invoices.
5. Check the amounts and click **Import** for each invoice.

The key is used only for these requests and is never stored. The invoice part of Telaris API v3 is new, so check the first invoices carefully.
