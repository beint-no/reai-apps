---
title: "Kustom & Accounting Integration"
seoTitle: "Kustom Payouts to ReAI | Free Integration"
description: "Fetch payouts from the Kustom Settlements API and create one balanced ReAI review voucher per payout with bank, clearing account and fees. Free and open source."
summary: "Record each Kustom payout in ReAI as a balanced voucher with sales, returns and fees."
industry: payments
webAppUrl: /app/kustom/
sourcePath: web/worker/apps/kustom/
highlights:
  - "Reads payouts through the Kustom Settlements API with your own API credentials"
  - "One balanced review voucher per payout"
  - "Uses the same 1579 clearing account as ReAI's Kustom accounting for WooCommerce"
---

## What moves into ReAI

The integration fetches the payouts Kustom created in the chosen month. For each payout in the company currency it creates a ReAI review voucher dated on the payout day.

| From Kustom | In ReAI |
| --- | --- |
| Amount paid out | Debit the bank account you choose |
| Sales | Credit a Kustom subaccount on 1579 |
| Returns and reversals | Debit 1579 |
| Fees and VAT on the fees | Debit the fee account, 7770 by default |
| Refunded fees | Credit the fee account |
| Holdbacks, releases and debt to Kustom | 1579 |

All lines use VAT code 0. Sales revenue and output VAT come from your invoices, not from the payout.

If you use ReAI's Kustom accounting for WooCommerce, payments are debited to a subaccount on 1579. Choose the same subaccount here, so the account shows what Kustom still owes you.

Fee settlements Kustom collects by invoice, debt statements and payouts in a currency other than the company's are not booked. Record them manually.

## Set up Kustom with ReAI

1. Sign in to the Kustom Portal, open **Developers** and **API**, and click **Generate new**. You need the admin or super admin role.
2. Copy the API username (Key ID) and the API password. The password is shown only once.
3. Create a Kustom subaccount on 1579 in ReAI if you do not have one.
4. Click **Open integration**, connect ReAI and choose the company.
5. Paste the credentials, choose the month, bank account and subaccount, and fetch the payouts.
6. Check each payout against the settlement report in the Kustom Portal and click **Create review voucher**.

The credentials are used only for these requests and are never stored.
