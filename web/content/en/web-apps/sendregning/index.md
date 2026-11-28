---
title: "SendRegning & Accounting Integration"
seoTitle: "SendRegning Invoices to ReAI | Free Integration"
description: "Fetch invoices and credit notes from SendRegning through the API and import them into ReAI with the same number, lines, VAT and KID. Free and open source."
summary: "Fetch the month's SendRegning invoices and credit notes and book them in ReAI with the SendRegning number."
industry: operations
webAppUrl: /app/sendregning/
sourcePath: web/worker/apps/sendregning/
highlights:
  - "Reads invoices and credit notes from SendRegning with your normal login"
  - "Keeps the invoice number, lines, currency, VAT and KID from SendRegning"
  - "Books the receivable, sales and output VAT in ReAI"
---

## What moves into ReAI

The integration fetches the invoices and credit notes with an invoice date in the month you choose. Each invoice is imported into ReAI with the same number and KID as in SendRegning and booked as a normal invoice. Use it every month while you invoice in SendRegning, or when you move your invoicing to ReAI.

| From SendRegning | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the SendRegning number, booked |
| Credit note | Imported credit note, applied to the invoice it credits when that invoice is in ReAI |
| Invoice line | Line excluding VAT, with the VAT code for the rate |
| KID | Payment reference on the invoice |
| Recipient | Existing customer found by organization number or email, otherwise a new customer |

Payments are not fetched. Match them to the invoices in ReAI bank reconciliation. The original invoices stay in SendRegning, which keeps them for as long as the law requires.

## Set up SendRegning with ReAI

1. Click **Open integration**, connect ReAI and choose the company.
2. Enter the email and password you use to log in at sendregning.no.
3. If your login has access to several SendRegning accounts, the integration lists them with their ID. Enter the ID of the account to fetch from.
4. Choose the month and fetch the documents.
5. Check the amounts and click **Import** for each invoice and credit note.

The login is used only for these requests and is never stored.
