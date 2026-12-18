---
title: "Revolut Business & Accounting Integration"
seoTitle: "Revolut Business Accounting Integration for ReAI: Card Expenses"
description: "Fetch card payments, card refunds and fees from the Revolut Business API, choose VAT per line and create one review voucher in ReAI against your Revolut bank account. Free and open source."
summary: "Fetch completed NOK card payments and refunds from Revolut Business for a period and create one balanced review voucher in ReAI."
industry: operations
webAppUrl: /app/revolut/
sourcePath: web/worker/apps/revolut/
highlights:
  - "Reads card payments and fees through the Revolut Business API with your own API key"
  - "Suggests VAT and accounts from your Revolut expenses, editable per line"
  - "Creates a review voucher with a duplicate check"
---

## What moves into ReAI

The integration fetches completed card payments, card refunds and fees in NOK for the period you choose. Each payment is posted to the line's expense account, each refund is credited to the same account, and each fee goes to `7770`. Transactions are dated by the day they were made, Norwegian time, so two periods that follow each other never overlap. The other side is the ReAI account for your Revolut account, for example `1925`.

| Line | Account in ReAI |
| --- | --- |
| Card payment | The line's expense account, for example `6800` |
| Card refund | Credit to the line's expense account |
| Revolut fee | `7770` |
| Other side | The account for your Revolut account, for example `1925` |

## VAT per line

In the preview every line has an expense account field and an optional input VAT selector. Lines without VAT are posted with code `0`.

If your team records expenses in Revolut Expenses, the integration suggests the VAT code from the expense's tax rate, and the account from its accounting category when the code has four digits. An expense split across rates or categories becomes one line per split. A refund gets the same suggestion as the original payment. You can change everything before you create the voucher.

Amounts are posted including VAT and ReAI separates the input VAT. A refund with a VAT code reverses the VAT. Set reverse charge for services bought abroad in ReAI when you attach the receipt. Transactions in currencies other than NOK are skipped.

## Setup

1. Open the API Console at **developer.revolut.com/console**, choose **API keys** and click **New**. Give the key the permission **Accounts → Transactions → Read**, and **Expenses → Expenses → Read** for VAT suggestions from your expenses.
2. Save the API key and the private signing key (`private.pem`) that the console generates.
3. Click **Open integration**, connect ReAI and choose the company.
4. Paste the API key and the content of `private.pem`, choose the period and accounts, and fetch the transactions.
5. Check the account and VAT on each line, tick the confirmation box and create the review voucher.

The keys are used only for that request and are never stored.
