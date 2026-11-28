---
title: "Stripe & Accounting Integration"
seoTitle: "Stripe Accounting Integration for ReAI: Invoices and Subscriptions"
description: Import paid Stripe invoices and stage recurring subscriptions into ReAI for free. Practical guide to migrating SaaS billing from Stripe to ReAI.
summary: Bring paid zero-VAT Stripe invoices into ReAI, stage active subscriptions with auto-billing off and book each Stripe payout as a voucher with sales, refunds and fees.
industry: payments
webAppUrl: /app/stripe/
sourcePath: web/worker/apps/stripe/
highlights:
  - "Uses a restricted Stripe key with read access only (rk_live_ or rk_test_)"
  - "Idempotent historical invoice import with accounting=none to prevent double-booking"
  - "Stages monthly or yearly subscriptions in ReAI with automatic billing disabled until you switch"
  - "Books each payout as a review voucher, with a duplicate check"
---

## What moves into ReAI

The integration is built for moving billing from Stripe to ReAI.

* **Paid invoices** without VAT import as historical invoices with `accounting=none`, linked to the ReAI customer with the same email. Revenue and VAT are not booked again, and the same invoice cannot be imported twice.
* **Active subscriptions** with one fixed monthly or yearly price are staged in ReAI from the next Stripe period, with automatic billing turned off. You check customer, price and VAT before you turn on billing in ReAI and stop it in Stripe.

Invoices and subscriptions with discounts, VAT, several lines or a currency other than the company currency show the reason and need manual handling.

## Book Stripe payouts

The integration fetches the payouts that reached your bank in the chosen month, matches them against pending ReAI bank transactions and books each payout as its own voucher for review. The voucher is built from the transactions Stripe lists for the payout: payments, refunds, disputes and fees. Only automatic payouts can be booked, because Stripe cannot list the transactions of manual or instant payouts.

| Line | ReAI account |
| --- | --- |
| Net payout | The bank account you choose |
| Customer payments and refunds | `1580`, or the clearing account you choose |
| Stripe fees | `7770`, or the expense account you choose |
| Disputes and other adjustments | The clearing account, or a separate account |

The fees get VAT code `0` by default. Stripe adds Norwegian VAT to the fees for accounts without an organisation number, and then you can choose input VAT. If the Stripe invoice shows reverse charge, you can choose code `86`. A payout that is already booked is skipped.

## Setup

1. In the Stripe Dashboard, open **Developers → API keys** and click **Create restricted key**. Grant read access to Customers, Invoices and Subscriptions, and copy the key starting with `rk_live_`.
2. Create a product without VAT in ReAI that the invoice lines can use.
3. Click **Open integration**, connect ReAI and choose the company.
4. Paste the key, choose the product and optionally a start date for invoices, then review the list. Import invoices and stage subscriptions one at a time.

For payouts, create a restricted key with read access to Balance and Payouts, choose the month and the ReAI bank account, and tick the payouts you want to book.

The key is used only for these requests and is never stored.
