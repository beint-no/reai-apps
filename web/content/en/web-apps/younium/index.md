---
title: "Younium & Accounting Integration"
seoTitle: "Younium Invoices to ReAI | Free Integration"
description: "Fetch posted Younium invoices and credit notes through the API and import them into ReAI with their number, lines, VAT, KID and PDF. Free and open source."
summary: "Import Younium invoices and credit notes into ReAI with the original number and PDF."
industry: operations
webAppUrl: /app/younium/
sourcePath: web/worker/apps/younium/
highlights:
  - "Reads posted invoices through Younium API 2.1 with a personal token"
  - "Keeps the invoice number, lines, VAT, KID and PDF from Younium"
  - "Books the invoice to the customer in ReAI, with a duplicate check"
---

## What moves into ReAI

The integration reads invoices and credit notes with status posted or settled in the period you choose. Each one is imported into ReAI with the same number and booked to the customer.

| From Younium | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the Younium number, due date and KID |
| Credit note | Imported credit note with negative amounts |
| Invoice line | Line with the Younium amounts and VAT, and the output VAT code for the rate |
| Revenue account on the line | The same account in ReAI if it exists, otherwise `3000`, `3010`, `3020` or `3100` by rate |
| Customer | Existing customer found by organisation number, email or name, otherwise a new customer |
| PDF | Attached to the invoice |

Drafts, cancelled invoices and on-account invoices stay in Younium. Match payments against the bank in ReAI.

## Setup

1. Click your name in the top right corner of Younium and choose **Privacy & Security → Personal Tokens → Generate Token**. Copy the **Client ID** and **Secret Key**.
2. Click **Open integration**, connect ReAI and choose the company.
3. Enter the client ID, secret key, region and period. If you have several legal entities in Younium, enter the entity name or ID.
4. Choose the VAT code for 0 % lines and fetch the invoices.
5. Check the list and click **Import** for each invoice.

The key is used only for these requests and is never stored.
