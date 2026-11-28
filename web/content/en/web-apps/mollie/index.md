---
title: "Mollie & Accounting Integration"
seoTitle: "Mollie Settlement Reconciliation for ReAI"
description: "Match Mollie payouts against bank transactions in ReAI and download a reconciliation CSV. Free and open source."
summary: Fetch Mollie settlements through the Settlements API, match each payout to the bank in ReAI and book the settlement as a voucher.
industry: payments
webAppUrl: /app/mollie/
sourcePath: web/worker/apps/mollie/
highlights:
  - "Reads Mollie settlements with an advanced access token"
  - "Books each settlement as a review voucher, with a duplicate check"
  - "Matches payouts against pending ReAI bank transactions within 8 days"
---

## What moves into ReAI

The integration lists every Mollie settlement paid out in the chosen month in the company currency, with the payout, the payment volume and the costs Mollie deducted. Each payout is matched against pending transactions on the bank account you choose in ReAI: same amount within 8 days, and the settlement reference when it appears in the bank text.

## Book each settlement as a voucher

When you choose the ReAI bank account, you can book each settlement as its own voucher for review. Payments, refunds and costs come from the settlement periods. Mollie deducts its costs from the payout and sends an invoice as a receipt, so do not book that invoice again. The sales themselves come from your webshop. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Mollie fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

Payment services are VAT exempt, so the fees get VAT code `0`. If the Mollie invoice shows reverse charge, you can choose code `86`. If Mollie states VAT on the fees, you can choose input VAT instead. Fees invoiced separately are booked from the invoice.

## Setup

1. Log in to Mollie as an admin and open **Developers → API keys**.
2. Create an advanced access token with the **settlements.read** permission and copy it. It is shown only once.
3. Click **Open integration**, connect ReAI, choose the bank account and month, and paste the token.

The token is used only for that request and is never stored.
