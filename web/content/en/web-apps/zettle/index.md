---
title: "PayPal Point of Sale (Zettle) & Accounting"
seoTitle: "PayPal Point of Sale (Zettle) Accounting Integration for ReAI: Payout Reconciliation"
description: "Compare PayPal Point of Sale payouts, formerly Zettle, against pending ReAI bank transactions and export a CSV report. Free and open source."
summary: Match PayPal Point of Sale (Zettle) payouts against pending ReAI bank transactions, export a CSV report and book each payout as a voucher.
industry: payments
webAppUrl: /app/zettle/
sourcePath: web/worker/apps/zettle/
highlights:
  - "Reads payouts through the Finance API with a READ:FINANCE API key"
  - "Matches payouts against ReAI bank transactions within 8 days"
  - "Books each payout as a review voucher, with a duplicate check"
---

## Reconciling payouts against the bank

Zettle by PayPal is now called PayPal Point of Sale. Card sales collect in the liquid account, card fees are deducted and the net amount is paid out to your bank account or PayPal account. The integration fetches one month of payouts in Norwegian time and matches them against pending ReAI bank transactions by amount, date and reference. Payouts that failed and returned to the liquid account are left out.

## Book each payout as a voucher

When you choose the ReAI bank account, you can book each payout as its own voucher for review. Each payout is built from the liquid account transactions since the previous payout: card payments, refunds, fees and any chargebacks. Payouts to the PayPal account never reach the bank, so leave them unticked. A voucher is only created when the figures add up to the amount paid out, and a settlement that is already booked is skipped.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| PayPal fees | `7770`, or the expense account you choose |
| Chargebacks and other adjustments | The clearing account, or a separate account |

Payment services are VAT exempt, so the fees get VAT code `0`. If the PayPal invoice shows reverse charge, you can choose code `86`. Fees invoiced separately are booked from the invoice.

## Setup

1. Sign in at **my.zettle.com/apps/api-keys** and create an API key with the **READ:FINANCE** scope. Copy the key and the client ID shown after the key is created.
2. Click **Open integration**, connect ReAI and choose the company.
3. Enter the client ID, API key and month, and choose the ReAI bank account.
4. Check the matches and download the CSV report.

The key is used only for that request and is never stored.
