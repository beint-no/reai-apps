---
title: "Walley & Accounting Integration"
seoTitle: "Walley Settlement Reconciliation for ReAI"
description: "Match Walley settlement payouts against ReAI bank transactions and download a reconciliation CSV. Free and open source."
summary: Fetch Walley settlements through the Reports API, match each payout to the bank in ReAI and book the settlement as a voucher.
industry: payments
webAppUrl: /app/walley/
sourcePath: web/worker/apps/walley/
highlights:
  - "Reads Walley settlements with a Merchant Hub API key"
  - "Books each settlement as a review voucher, with a duplicate check"
  - "Matches payouts against pending ReAI bank transactions within 8 days"
---

## What moves into ReAI

The integration lists every Walley settlement paid out in the chosen month, with the paid amount, the Walley fees (compensations), the store and the period the settlement covers. Each payout is matched against pending transactions on the ReAI bank account you choose: same amount within 8 days, and the settlement reference when your bank text contains it.

## Book each settlement as a voucher

When you choose the ReAI bank account, you can book each settlement as its own voucher for review. Captures, refunds, fees, adjustments and the balance from the previous settlement come from the Walley settlement. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Walley fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

Payment services are VAT exempt, so the fees get VAT code `0`. If the Walley invoice shows reverse charge, you can choose code `86`. Fees invoiced separately are booked from the invoice.

## Setup

1. Log in to Walley Merchant Hub, click your name in the top right menu and choose **Manage Organization**.
2. Choose **Create new** and then **Api key**, fill out the form and select **Create**.
3. Copy the client ID and the secret. The secret is shown only once.
4. Click **Open integration**, connect your ReAI company, choose the bank account and month, and paste the client ID and secret.

The client ID and secret are used only for this request and are never stored.
