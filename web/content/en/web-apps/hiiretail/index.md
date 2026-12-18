---
title: "Hii Retail & Accounting Integration"
seoTitle: "Hii Retail by Extenda Retail to ReAI | Free Integration"
description: "Fetch a store's General Ledger day from the Hii Retail General Ledger API and create one balanced review voucher in ReAI with output VAT codes. Free and open source."
summary: "Turn the General Ledger journal for one Hii Retail store day into one balanced review voucher in ReAI."
industry: payments
webAppUrl: /app/hiiretail/
sourcePath: web/worker/apps/hiiretail/
highlights:
  - "Reads the day's totals per account from the Hii Retail General Ledger API"
  - "Books sales including VAT with ReAI VAT codes"
  - "Creates a review voucher with a duplicate check"
---

## What moves into ReAI

Hii Retail totals each store day per account using the accounting rules you have set up. The integration fetches the totals for one store and one ended day and shows one balanced voucher. Nothing is booked until you have checked the proposal and created the voucher.

| From Hii Retail | In ReAI |
| --- | --- |
| Payments per tender | The account you choose, without VAT |
| Sales and returns per sales account | The sales account, including VAT, with the output VAT code for the rate |
| VAT account | Added to the sales at the same rate, so ReAI books the VAT |
| Cash rounding, gift cards, paid in and paid out | The account you choose, without VAT |

Sales and returns stay separate, as in Hii Retail. Four digit account numbers from Hii Retail are suggested as the ReAI account, and you choose the VAT rate for each VAT account.

The integration covers stores on the Hii Retail cloud platform. Older Extenda Retail Suite and former Visma Retail installations do not have this API. ExtendaGO has its own integration.

## Set up Hii Retail with ReAI

1. Sign in to OCMS for your tenant at `https://<tenant>.hiiretail.com/ocms` with the admin user from Extenda.
2. Create a registration template under **Templates** with a role that has the permissions `gle.general-ledger.aggregations` and `gle.general-ledger.transactions`, or ask Extenda to set it up.
3. Register an OAuth client from the template and approve it in OCMS if it is pending. Keep the client ID and client secret.
4. Click **Open integration**, connect ReAI and choose the company.
5. Enter the client ID, client secret, store ID and day, and fetch the totals.
6. Check the accounts and VAT rates, tick the confirmation and create the voucher.

The client ID and secret are used only for this fetch and are never stored. Changes that reach Hii Retail after the day is booked are recorded as a correction in ReAI.
