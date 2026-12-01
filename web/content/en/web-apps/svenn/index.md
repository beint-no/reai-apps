---
title: "Svenn integration for ReAI"
description: "Review approved Svenn hours and import them into ReAI Timesheets."
summary: "Import approved Svenn hours from an Excel report saved as CSV."
industry: operations
webAppUrl: /app/svenn/
sourcePath: web/worker/apps/svenn/
highlights:
  - "Try a sample before connecting a company"
  - "Review daily hours by employee and project"
---

## Import approved hours

1. In Svenn, export a detailed timesheet report to Excel. Include **Dato**, **Ansatt**, **Godkjent** and **Totalt antall timer**. Use complete days for each employee. Include **Prosjekt** and **Notater** if you want those fields.
2. Save the worksheet as CSV. Use the sample CSV as a template if the report has a different layout.
3. Open the integration, connect your company and preview the CSV. Check the employee and project matches and the daily hours, then save the rows you want.

For draft orders, add the customer, invoiced status and confirmed amount in NOK excluding VAT in **Kunde**, **Fakturert** and **Beløp eks. mva**. Review the draft and its default VAT code in ReAI before invoicing.

ReAI developed this integration and is responsible for it. Svenn has not reviewed or quality-assured it.
