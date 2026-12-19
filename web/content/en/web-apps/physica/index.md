---
title: "Monthly accounts from Physica Web"
seoTitle: "Physica Web and ReAI | Free accounting integration for physiotherapists"
description: "Post monthly sales and payments from Physica Web in one ReAI voucher. Check the change in receivables without uploading patient records."
summary: "Turn monthly Physica Web reports into one voucher. Compare sales with payments and check the change in receivables."
industry: operations
webAppUrl: /app/physica/
sourcePath: web/worker/apps/physica/
highlights:
  - "Use totals from Physica Web without uploading reports"
  - "Separate treatment outside VAT from goods sold with 25% VAT"
  - "Preview the ledger entries before posting in ReAI"
---

## From reports to a voucher

Open **Settings → Reports** in Physica Web and [generate reports for a completed month](https://help.physica.no/nb/articles/476140-slik-genererer-du-regnskapsrapporter). Use turnover, payments and outstanding balances. Choose **Try a sample** to see an example first.

1. Select the month. Enter treatment revenue, goods including VAT, cash receipts and other payments in NOK. Use invoice dates for sales and payment dates for receipts, including payments for earlier invoices.
2. Connect to the right company in ReAI. Choose **Preview voucher**. Opening receivables plus sales minus payments should equal closing receivables.
3. Select separate 1579 subaccounts for receivables and payment clearing. Create them in ReAI first if needed. Confirming and posting writes to the ledger on the last day of the month and flags the voucher for review.

Treatment outside VAT goes to 3220 with VAT code 6 and goods to 3000 with code 3. Cash goes to 1900. Match other payments to bank deposits through the clearing subaccount and record fees separately.

## Coverage

The app supports Physica Web and companies accounting in NOK. Physica Desktop and automatic transfers on period close are unsupported. Review credit notes, partial payments and refunds separately. Check for sales already posted through other integrations.

## Test the API with fictional data

Automatic prefill is a preview-only pilot. Select **Clear pilot data** to return to manual entry. Use only a test clinic with fictional data. If **Apps → API** is available, create a personal token with only the invoices-read permission. Your browser reads invoice history directly from Physica. Only the month and totals go to the app for preview. Never email your token.

We have yet to verify access with an authenticated Physica clinic. Use reports if the API is unavailable or figures differ. Keep names, clinical notes and other patient information out of ReAI.
