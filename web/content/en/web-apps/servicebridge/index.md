---
title: "GPS Insight Field Service (ServiceBridge) & Accounting Integration"
seoTitle: "GPS Insight Field Service Invoices to ReAI | Free Integration"
description: "Fetch invoices from GPS Insight Field Service Management, formerly ServiceBridge, through the API and import them into ReAI with number, due date and VAT. Free and open source."
summary: "Import invoices from GPS Insight Field Service (ServiceBridge) into ReAI, booked to the customer."
industry: operations
webAppUrl: /app/servicebridge/
sourcePath: web/worker/apps/servicebridge/
highlights:
  - "Reads invoices through Public API v4.5 with your user ID and password"
  - "Keeps the invoice number, due date and VAT from the field service system"
  - "Books the invoice to the customer in ReAI, with a duplicate check"
---

## What moves into ReAI

The integration reads invoices dated in the period you choose. Each one is imported into ReAI with the same number and booked to the customer.

| From GPS Insight Field Service | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the number and due date from the field service system |
| Amount excluding VAT and VAT | One line with the amount and the VAT code for the rate (25 %, 15 %, 12 % or 0 %) |
| Job numbers | Text on the invoice line |
| Customer | Existing customer found by email or name, otherwise a new customer |

The API only gives totals per invoice, so an invoice with several VAT rates is left for you to book by hand. Match payments against the bank in ReAI.

## Setup

1. Use a GPS Insight Field Service user with access to invoices. If you get a message that the Public API is disabled, ask GPS Insight support to enable it for your account.
2. Click **Open integration**, connect ReAI and choose the company.
3. Enter the user ID, password and period. Enter a sales account if you do not want the default account for the rate.
4. Fetch the invoices, check the list and click **Import** for each invoice.

The password is used only to get a session key and is never stored.
