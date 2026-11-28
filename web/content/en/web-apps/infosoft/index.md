---
title: "INFO-Subscription & Accounting Integration"
seoTitle: "INFO-Subscription to ReAI | Free Integration"
description: "Fetch invoices and credit notes from INFO-Subscription through the API and book the month's sales as one balanced ReAI voucher with VAT codes. Free and open source."
summary: "Book INFO-Subscription invoices and credit notes as one ReAI voucher per month, split by issue day and VAT rate."
industry: operations
webAppUrl: /app/infosoft/
sourcePath: web/worker/apps/infosoft/
highlights:
  - "Reads invoices and credit notes through the INFO-Subscription API"
  - "Splits sales by VAT rate with the matching ReAI VAT codes"
  - "Creates one voucher per month that you review before it is booked"
---

## What moves into ReAI

The integration fetches the invoices and credit notes INFO-Subscription issued in one month and creates one balanced review voucher in ReAI. Each issue day gets its own postings with the right date.

| From INFO-Subscription | In ReAI |
| --- | --- |
| Invoiced amount | Debit 1570 (receivables followed up in INFO-Subscription) |
| Sales with 25% VAT | Credit 3000 with VAT code 3 |
| Sales with 15% and 12% VAT | Credit 3010 and 3020 with VAT codes 31 and 33 |
| Sales without VAT, such as newspapers | Credit 3100 with VAT code 5 |
| Credit note | Reverse posting on the credit note's day |
| Rounding | 7790 |

The subscriber ledger, payments, reminders and write-offs stay in INFO-Subscription. Book bank receipts against 1570 in ReAI.

Documents in another currency or with foreign VAT rates stop the booking and are listed, so you can correct them first.

## Set up INFO-Subscription with ReAI

1. Ask Infosoft support (support@infosoft.no) for INFO-Subscription API credentials with read access to invoices and credit notes. You get a client ID, a client secret and a tenant ID.
2. If you have several selling organizations in INFO-Subscription, also ask for the organization ID of the company you book.
3. Click **Open integration**, connect ReAI and choose the company.
4. Enter the credentials, choose the month and fetch the invoices.
5. Check the totals against the invoice journal in INFO-Subscription and click **Create review voucher in ReAI**. A month can be booked once it has ended.

The credentials are used only for these requests and are never stored.
