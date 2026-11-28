---
title: "OPERA Cloud & Accounting Integration"
seoTitle: "OPERA Cloud Daily Revenue to ReAI | Free Integration"
description: "Fetch one business date of postings from Oracle OPERA Cloud through OHIP and create one balanced ReAI review voucher with revenue per VAT rate and payments. Free and open source."
summary: "Book OPERA Cloud revenue and payments for one business date as one review voucher in ReAI."
industry: payments
webAppUrl: /app/opera-cloud/
sourcePath: web/worker/apps/opera-cloud/
highlights:
  - "Reads postings with net and VAT through the OHIP Cashiering Async API"
  - "Groups revenue by transaction code and VAT rate, and payments by payment code"
  - "Creates a review voucher in ReAI, with a duplicate check per date"
---

## What moves into ReAI

The integration reads every posting for one business date from OPERA Cloud and shows one voucher. Nothing is booked until you check the preview against the OPERA trial balance and create the voucher.

| From OPERA Cloud | Account in ReAI |
| --- | --- |
| Revenue per transaction code and VAT rate | The account you set for the code, otherwise `3000`, `3010`, `3020` or `3100` by rate, posted including VAT |
| Payment per payment code | The account you set for the code, otherwise clearing account `1580` |
| Change in the guest and AR ledger | The account you set, `1570` by default |

ReAI splits each revenue line into taxable base and output VAT. Postings with a VAT rate that is not Norwegian stop the voucher.

The integration works with OPERA Cloud only. Older OPERA 5 installed on premises has no API.

## Setup

1. The hotel needs OPERA Cloud Foundation, and Oracle must have onboarded the chain to OHIP (Oracle Hospitality Integration Platform).
2. Give the user the role **DEVELOPERPORTALACCESS** in OPERA Cloud and sign in to the OHIP Developer Portal.
3. Open the **Environments** tab, click the environment and copy the gateway address, client ID, client secret, enterprise ID and scope.
4. Register an application under **Applications**, subscribe it to the Cashiering Async API and copy the application key.
5. Click **Open integration**, connect ReAI and choose the company. Enter the values, the hotel ID and the business date, and optionally an account per transaction code, for example `1000=3020`.
6. If the job is not ready, click **Check again** after a few seconds. Check the voucher against the trial balance and create it.

The keys are used only for these requests and are never stored.
