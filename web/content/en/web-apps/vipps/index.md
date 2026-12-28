---
title: "Vipps & Accounting Integration"
seoTitle: "Vipps Accounting Integration for ReAI: Payout Reconciliation"
description: Reconcile Vipps MobilePay payouts against your ReAI bank feed for free using ReAI's official accounting partner integration. Works with both Vippsnummer and ePayment.
summary: Match Vipps MobilePay scheduled payouts with pending ReAI bank transactions, export an audit CSV and book each payout as a voucher — no API keys to copy.
industry: payments
webAppUrl: /app/vipps/
sourcePath: web/worker/apps/vipps/
highlights:
  - "Official Vipps MobilePay accounting partner integration — no API keys to copy"
  - "Works for both ePayment/Recurring and Vippsnummer sales units"
  - "Matches payouts against pending ReAI bank transactions within an 8-day window and books review vouchers"
---

## How Vipps fits into your accounting

Vipps MobilePay often pays out the net amount after fees, or groups several days of sales into one payout. The integration fetches the scheduled payouts for one month from the Report API using ReAI's accounting partner access and matches them against pending ReAI bank transactions by amount, date and reference.

| Posting | Typical account | What to check |
| --- | --- | --- |
| Sales | `3000` or `3100` | Booked from your webshop, POS or invoice |
| Vipps clearing | `1580` | Time between sale and payout |
| Vipps fees | `7770` (VAT code `0`) | Financial service without VAT |
| Bank deposit | `1920` | Matched against the Vipps payout |

## Book each payout as a voucher

When you choose the ReAI bank account, you can book each payout as its own voucher for review. A payout covers one or more complete ledger days. The voucher includes the payments, refunds and fees of those days, and any balance Vipps keeps. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Vipps fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

Vipps fees are a financial service without VAT and get VAT code `0`. Fees invoiced separately are booked from the invoice.

## Setup

1. Sign in at **portal.vippsmobilepay.com**, click **Reports** in the sidebar and open the **Accounting partners** tab. Click **Edit partner access** and grant **ReAI** access to the sales unit(s) you want to reconcile.
2. Click **Open integration**, connect to ReAI and choose your company. Your authorized Vipps sales units and matching bank account load automatically.
3. Choose the month, click **Review Vipps payouts**, check the matches and download the CSV report or book review vouchers.

No Vipps API keys need to be copied or shared. Both ePayment/Recurring and Vippsnummer sales units are supported, and a sales unit can have multiple accounting partners at the same time. ReAI only displays Vipps ledgers belonging to the connected company's organization number.
