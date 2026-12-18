---
title: "ProdSys & Accounting Integration"
seoTitle: "ProdSys Invoices to ReAI | Free Integration"
description: "Fetch invoices from ProdSys through the API and import them into ReAI with the invoice number, KID, lines, VAT and customer. Free and open source."
summary: "Fetch the invoices you issued in ProdSys and import them into ReAI with the same number."
industry: operations
webAppUrl: /app/prodsys/
sourcePath: web/worker/apps/prodsys/
highlights:
  - "Reads issued invoices through the ProdSys API with a token you create yourself"
  - "Keeps the invoice number, KID, currency and VAT rate from ProdSys"
  - "Finds the customer in ReAI by organization number or email, otherwise creates it"
---

## What moves into ReAI

The integration fetches the invoices issued in ProdSys in the period you choose. Each invoice is imported into ReAI with the ProdSys invoice number and KID and booked by ReAI.

| From ProdSys | In ReAI |
| --- | --- |
| Issued invoice | Imported invoice with the ProdSys number |
| Invoice with a negative total | Credit note |
| Invoice line | Order line excluding VAT, with discount and the VAT code for the rate |
| Customer | Existing customer found by organization number or email, otherwise a new customer |
| Payment date and KID | Due date and payment reference |

Invoices whose lines do not match the total stay in ProdSys with an explanation. Record payments in ReAI with bank reconciliation.

If you already export from ProdSys to another accounting system, the list shows which invoices were exported. Import them only if ReAI is to keep the books.

## Set up ProdSys with ReAI

1. In ProdSys open **Contacts**, **Employees** and add an employee for the API, for example "API Account".
2. Open **System**, **User**, add that employee as an active user and give it the **Web API USER** role and access to invoices.
3. Set an expiry date, click **Generate token** and copy the token. Save the user.
4. Click **Open integration**, connect ReAI and choose the company.
5. Paste the token, choose the period and fetch the invoices.
6. Check the list and click **Import invoice** for each invoice.

The token is used only for these requests and is never stored.
