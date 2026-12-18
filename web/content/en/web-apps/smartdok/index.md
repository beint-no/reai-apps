---
title: "SmartDok & Accounting Integration"
seoTitle: "SmartDok Hours Integration for ReAI: Attested Hours to Timesheets"
description: "Fetch attested work hours from the SmartDok API into ReAI Timesheets, and stage invoice bases as ReAI orders. Free and open source."
summary: "Fetch attested SmartDok hours into ReAI Timesheets, and invoice bases as ReAI orders."
industry: operations
webAppUrl: /app/smartdok/
sourcePath: web/worker/apps/smartdok/
highlights:
  - "Reads attested work hours through the SmartDok API with an API access token"
  - "Shows employee, project, subproject and wage type before anything is posted"
  - "Posts each line as a timesheet entry for the chosen ReAI employee and project"
  - "Turns invoice bases with hours, machine hours and goods into ReAI orders"
---

## What moves into ReAI

The integration reads attested SmartDok hours within the chosen period, at most 93 days at a time. Hours already exported to payroll are included. Absence, additions, allowances and machine hours are left out. You can limit it to one employee by name or employee number. Hours are net hours after breaks when SmartDok provides them.

You post lines one by one to ReAI Timesheets for the employee and project you choose. A line that is already posted is not posted again.

## Invoice bases to orders

The integration can also fetch the SmartDok invoice bases for a period. Each basis becomes a ReAI order with the SmartDok rows, such as hours, machine hours, goods and transport, as your SmartDok invoice settings define them. Prices exclude VAT, and ReAI uses the customer's VAT code. The customer is found by customer number or name, otherwise you choose one. Drafts and credited bases are listed but not offered. A basis with a discount or surcharge is flagged so you can adjust the order. Each basis can be staged only once, and you invoice the order from ReAI.

## Setup

1. Sign in to SmartDok as an administrator and open **Company settings → API administration**. Generate an API access token. If the menu is missing, order API access from SmartDok.
2. Click **Open integration**, connect ReAI and choose the company.
3. Enter the token and the period, then choose the ReAI employee and an optional project.
4. Check the hours and click **Post to ReAI** on the lines you want to record.
5. For invoice bases, enter the token and period under **Stage SmartDok invoice bases as ReAI orders** and click **Stage order**.

The token is used only for that request and is never stored.
