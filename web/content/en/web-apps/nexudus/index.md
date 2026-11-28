---
title: "Nexudus & Accounting Integration"
seoTitle: "Nexudus Invoices to ReAI | Free Integration"
description: "Fetch Nexudus invoices and credit notes through the API and import them into ReAI with their number, lines and VAT, booked to the customer. Free and open source."
summary: "Import invoices and credit notes from your Nexudus coworking space into ReAI with the original number."
industry: real-estate
webAppUrl: /app/nexudus/
sourcePath: web/worker/apps/nexudus/
highlights:
  - "Reads issued invoices through the Nexudus REST API with an administrator login"
  - "Keeps the invoice number, lines, VAT and revenue account from Nexudus"
  - "Books the invoice to the customer in ReAI, with a duplicate check"
---

## What moves into ReAI

The integration reads issued invoices and credit notes created in the period you choose, for all locations or one location. Each one is imported into ReAI with the same number and booked to the customer.

| From Nexudus | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the Nexudus number and due date |
| Credit note | Imported credit note with negative amounts |
| Invoice line | Line with the Nexudus amounts and VAT, and the VAT code for the rate |
| Financial account on the line | The same account in ReAI if it exists, otherwise `3000`, `3010`, `3020` or `3100` by rate |
| Customer | Existing customer found by organisation number, email or name, otherwise a new customer |

Lines without VAT get the code you choose, for example outside the VAT Act for office rent. Drafts and voided invoices stay in Nexudus. Match payments against the bank in ReAI.

## Setup

1. Use a Nexudus administrator with access to invoices. If the user has two factor authentication, you need the code from the authenticator app.
2. Click **Open integration**, connect ReAI and choose the company.
3. Enter the email, password, any code and the period. Leave the location empty to include every location.
4. Choose the VAT code for 0 % lines and fetch the invoices.
5. Check the list and click **Import** for each invoice.

The password is used only to get an access token and is never stored.
