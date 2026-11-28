---
title: "Klarna & Accounting Integration"
seoTitle: "Klarna Integration for ReAI: Payout Reconciliation"
description: Match Klarna payouts against ReAI bank transactions and download a reconciliation report. Free and open source.
summary: Compare Klarna Settlements API payouts with pending ReAI bank transactions, export a reconciliation CSV and book each settlement as a voucher.
industry: payments
webAppUrl: /app/klarna/
sourcePath: web/worker/apps/klarna/
highlights:
  - "Reads payouts from the Klarna Settlements API with sales, fees and returns"
  - "Finds matching ReAI bank transactions by payment reference or amount"
  - "Books each settlement as a review voucher, with a duplicate check"
---

## How Klarna settlements work in accounting

Klarna batches captures, refunds and fees into periodic settlement payouts. The amount paid to your bank account is net of fees and returns and carries Klarna's `payment_reference`. Post sales against a clearing account, typically `1580`, so its balance returns to zero once the net payout and the fee (`7770`, VAT code `0`) are booked.

## Book each settlement as a voucher

When you choose the ReAI bank account, you can book each settlement as its own voucher for review. Sales, returns, disputes, fees and holdbacks come from the totals of the Klarna settlement. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Klarna fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

Payment services are VAT exempt, so the fees get VAT code `0`. If the Klarna invoice shows reverse charge, you can choose code `86`. If Klarna states VAT on the fees, you can choose input VAT instead. Fees invoiced separately are booked from the invoice.

## Setup

1. Get an API key (`klarna_live_api_…`) in the Klarna Partner Portal, or ask Klarna merchant support for one.
2. Click **Open integration**, connect ReAI, pick your bank account and payout month, and click **Review Klarna payouts**.
3. Check the matches between Klarna payouts and ReAI bank lines and download the CSV report as documentation.

The integration uses Klarna's European API (`api.klarna.com`). The key is used only for that request and is never stored.
