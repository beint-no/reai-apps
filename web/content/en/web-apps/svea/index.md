---
title: "Svea Checkout & Accounting Integration"
seoTitle: "Svea Checkout Payout Reconciliation for ReAI"
description: "Match daily Svea Checkout payouts against ReAI bank transactions and download a reconciliation CSV. Free and open source."
summary: Fetch Svea reconciliation reports for each day of a month, match every payout to the bank in ReAI and book it as a voucher.
industry: payments
webAppUrl: /app/svea/
sourcePath: web/worker/apps/svea/
highlights:
  - "Reads the Svea Payment Admin API reconciliation report for each payout date"
  - "Books each payout as a review voucher, with a duplicate check"
  - "Matches payouts against pending ReAI bank transactions within 8 days"
---

## What moves into ReAI

Svea creates one reconciliation report per payout date. The integration reads the reports for every past day of the chosen month and shows the amount Svea paid to your bank account (including withholding and opening debt), the Svea fees including VAT and the number of transactions in the payout. Each payout is matched against pending transactions on the ReAI bank account you choose: same amount within 8 days.

## Book each payout as a voucher

When you choose the ReAI bank account, you can book each payout as its own voucher for review. Order amounts and credits come from the report rows, and the fees with VAT from the summary. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Svea fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

The fees get VAT code `0`. If the report states VAT on the fees, you can choose input VAT instead. Fees invoiced separately are booked from the invoice.

## Setup

1. Find the Checkout merchant ID and secret key that Svea issued for your Svea Checkout agreement. If you do not have them, ask Svea.
2. Ask Svea to activate reconciliation reports for your merchant if they are not active. The report is available when Svea is your payment facilitator.
3. Click **Open integration**, connect your ReAI company, choose the bank account and month, and enter the merchant ID and secret key.

The secret key only signs the requests and is never stored.
