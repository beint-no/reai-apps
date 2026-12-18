---
title: "Restolution POS & Accounting Integration"
seoTitle: "Restolution Daily Sales to ReAI | Free Open Source Integration"
description: "Fetch one day of bookkeeping rows from the Restolution JSON API and create a balanced review voucher in ReAI with the accounts from Restolution and output VAT codes."
summary: "Turn the day's Restolution bookkeeping rows into one balanced review voucher in ReAI."
industry: payments
webAppUrl: /app/restolution/
sourcePath: web/worker/apps/restolution/
highlights:
  - "Reads bookkeeping rows through the Restolution JSON API with your API key and secret"
  - "Uses the accounts set up in Restolution and the VAT codes in ReAI"
  - "Creates a voucher you approve in ReAI; keys are never stored"
---

## What moves into ReAI

For the sale date you choose, the app fetches the bookkeeping rows from Restolution (`getBookkeepingRows`) and combines them into one review voucher in ReAI:

| From Restolution | In ReAI | VAT code |
| --- | --- | --- |
| Payments (card, cash, Vipps and similar) | Debit on the Restolution account | 0 |
| Sales at 25% VAT, VAT included | Credit on the Restolution account | 3 |
| Sales at 15% VAT, VAT included | Credit on the Restolution account | 31 |
| Sales at 12% VAT, VAT included | Credit on the Restolution account | 33 |
| Sales without VAT in account class 3 | Credit on the Restolution account | 5 |
| Inpayments, such as gift cards | Credit on the Restolution account | 0 |

ReAI splits each sales line into revenue and output VAT from the VAT code, so the sales appear in the VAT return. The cost centre is shown in each line's text. The voucher is flagged for review and is only created when payments and sales balance. The same day and cost centre cannot be booked twice.

## Set up Restolution with ReAI

1. Set up the bookkeeping accounts in Restolution so that article groups and payment types use accounts that exist in ReAI.
2. Ask Restolution support (support@restolution.no) for a JSON API key for your clients. You receive an API key and a secret.
3. Reconcile the day in Restolution.
4. Open the app, click **Connect to ReAI** and choose the company.
5. Enter the key, secret and sale date, and optionally the cost centres. Click **Fetch from Restolution API**, check the preview and create the voucher.

Only Norwegian VAT rates are supported. Storage changes are not booked. Check the voucher against the Restolution day reports.
