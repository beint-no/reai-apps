---
title: "Flow Retail & Accounting Integration"
seoTitle: "Flow Retail Accounting Integration for ReAI: Daily Postings per Store"
description: "Book the Flow Retail accounting report in ReAI as one review voucher per store and day, using the accounts and VAT codes mapped in Flow Retail, with the report attached. Free and open source."
summary: "Fetch the Flow Retail accounting report for one or more stores and a date range, and create one balanced review voucher per store and day in ReAI."
industry: payments
webAppUrl: /app/flow-retail/
sourcePath: web/worker/apps/flow-retail/
highlights:
  - "Reads the daily accounting report from the Flow Retail API v2 for several stores and up to 31 days at a time"
  - "Keeps the accounts and VAT codes from Flow Retail and checks the rates against the Flow Retail VAT list"
  - "Creates one review voucher per store and day with the report PDF attached, skipping days already booked"
---

## What moves into ReAI

Flow Retail aggregates each day's sales into debit and credit postings with accounts and VAT codes. The integration fetches that report for every store and day you choose and shows a status for each day before you book.

| Line | Account in ReAI |
| --- | --- |
| Cash, terminal, Vipps and other payments | The accounts mapped in Flow Retail |
| Sales | The revenue accounts mapped in Flow Retail |
| Rounding, cash withdrawals and bank deposits | The accounts Flow Retail sends |

Sales are posted including VAT with the VAT code from Flow Retail, and ReAI splits taxable base and output VAT. When Flow Retail posts VAT on its own `27xx` line, that VAT is added back to the sales with the same code after a rate check. A voucher can only be created when debit equals credit.

Each store gets its own voucher. When ReAI has a department with the store's name, the voucher is posted to that department. The Flow Retail accounting report is attached to the voucher as a PDF.

## Setup

1. API access is included from Flow Pro. In Flow Retail Admin, create an Integration user with the Reporting permission and generate an integration token.
2. Find your tenant id (client) in Flow Retail Admin. With several organizations, you also need the id of the one that belongs to this company.
3. Click **Open integration**, connect ReAI and choose the company.
4. Enter the token, the tenant id and the dates. Leave stores blank to include every active store, or enter names or ids.
5. Check the days in the preview, tick the confirmation box and create the vouchers. Up to 8 vouchers are created per click, and the next batch button books the rest.

When Flow Retail uses an account that does not exist in ReAI, or a receivable that needs a customer in ReAI, add a mapping such as `1500=1570`. Days already booked are skipped. Today can be previewed but is booked only once the day is over.

The token is sent only with the requests you start and is never stored.
