---
title: "OfficeRnD & Accounting Integration"
seoTitle: "OfficeRnD Invoices to ReAI | Free Integration"
description: "Fetch OfficeRnD Flex invoices and credit notes through the API and import them into ReAI with their number, lines, VAT and PDF. Free and open source."
summary: "Import OfficeRnD invoices and credit notes into ReAI with the original number and PDF."
industry: real-estate
webAppUrl: /app/officernd/
sourcePath: web/worker/apps/officernd/
highlights:
  - "Reads invoices and credit notes through OfficeRnD API v2 with your own application"
  - "Keeps the invoice number, lines, VAT, revenue account and PDF from OfficeRnD"
  - "Books the invoice to the customer in ReAI, with a duplicate check"
---

## What moves into ReAI

The integration reads invoices and credit notes dated in the period you choose. Each one is imported into ReAI with the same number and booked to the customer.

| From OfficeRnD | In ReAI |
| --- | --- |
| Invoice | Imported invoice with the OfficeRnD number and due date |
| Credit note | Imported credit note with negative amounts |
| Invoice line | Line with the OfficeRnD amounts and VAT, and the VAT code for the rate |
| Revenue account | The account with the same code in ReAI if it exists, otherwise `3000`, `3010`, `3020` or `3100` by rate |
| Company or member | Existing customer found by organisation number, email or name, otherwise a new customer |
| PDF | Attached to the invoice |

Lines without VAT get the code you choose, for example outside the VAT Act for office rent. Drafts and voided invoices stay in OfficeRnD. Match payments against the bank in ReAI.

## Setup

1. In OfficeRnD, open **Settings → Data & Extensibility → Developer Tools** and create an application with read access to payments, payment documents, revenue accounts, companies and members.
2. Click **View** next to the application and copy the **Client ID** and **Client secret**.
3. Click **Open integration**, connect ReAI and choose the company.
4. Enter the organisation slug from your OfficeRnD address (the part after `app.officernd.com/`), the client ID, the secret and the period.
5. Choose the VAT code for 0 % lines, fetch the invoices and click **Import** for each invoice.

The key is used only for these requests and is never stored.
