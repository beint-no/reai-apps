---
title: "DMP reporting for Norwegian pharmacies"
seoTitle: "Pharmacy ledger to DMP worksheet | ReAI Apps"
description: "Review pharmacy subaccounts and prepare a 2026 DMP worksheet from the ReAI ledger. Export figures and check unmatched amounts before filing."
summary: "Set up pharmacy subaccounts and reconcile a 2026 DMP worksheet with the ReAI ledger."
industry: operations
webAppUrl: /app/dmp/
sourcePath: web/worker/apps/dmp/
highlights:
  - "Create selected subaccounts for sales, purchases and manager wages"
  - "Assign unclassified balances to DMP lines and download a CSV worksheet"
  - "Sign the completed PDF electronically and follow up with the auditor"
---

## Prepare the 2026 figures

1. Try the sample or connect a NOK company representing one pharmacy for the calendar year. Use ledger read access for reporting and ledger write access to create subaccounts.
2. Compare the suggested names with existing accounts and agree on the posting rules with your auditor. Select only the missing categories you need. This keeps the standard account numbers and leaves existing vouchers unchanged.
3. Generate the worksheet. Review excluded amounts, reconcile inventory and check [DMP's current guidance](https://www.dmp.no/tilvirkning-import-og-salg/apotekokonomi/regnskapsrapportering-for-apotek).

## Sign the annual report

Use the official workbook for the year ending 31 December 2026 once DMP publishes it. Check the accounting year inside the form. Complete the pharmacy details, product breakdown and applicable online sales fields. Keep the Excel file and export all relevant sheets as one unsigned PDF with the information sheet first.

### Sign in your browser

Choose **Sign in browser** to sign with your own PKCS#12 signing certificate (.p12 or .pfx) on a trusted device. Leave 12 mm of blank space at the bottom of page one. The files and password stay on your device. The app adds a visible footer and signs the complete PDF. Check your name and validate the signature and certificate in a PDF reader. Send this copy to the auditor for a separate signature on page one. Re-exporting or printing will lose the digital signature.

### Collect both signatures through ReAI

With document read and write access, choose **Manage signatures in ReAI**, enter the licence number and upload the PDF. Review the stored copy. Only an authorised representative of the licence holder should confirm. ReAI immediately records the connected user's electronic signature and emails the auditor a separate invitation. Check delivery and download the completed PDF after the auditor signs.

This uses ReAI's electronic signing service with signer emails and timestamps. It does not provide a certificate-based signature or BankID. Confirm the method with your auditor, check both signatures on page one and submit the PDF and Excel file to DMP separately.
