---
title: "SkatteFUNN Auditor Reporting"
seoTitle: "SkatteFUNN Cost Report, Quarterly Signing & Auditor PDF | ReAI Apps"
description: "Prepare SkatteFUNN auditor documentation with automatic 1.2‰ hourly rate caps (max NOK 700/h), quarterly browser signing and PDF export."
summary: "Document SkatteFUNN hours and costs, collect quarterly electronic sign-offs in browser and export an auditor PDF."
industry: operations
tool: true
webAppUrl: /app/skattefunn/
sourcePath: web/worker/apps/skattefunn/
highlights:
  - "Automatically calculates statutory hourly rates (1.2‰ of 100% FTE salary, capped at NOK 700/h and 1,850 h/year)"
  - "Quarterly electronic checkbox sign-off in browser for employee and project leader with UTC timestamps and SHA-256 checks"
  - "Manual mode works fully in the browser with no account, or import employees, salaries, timesheets and costs from ReAI"
  - "Generates a multi-page auditor PDF and Excel-ready CSV locally in your browser"
---

## Prepare the documentation your auditor needs for SkatteFUNN

Every Norwegian company claiming the 19% [SkatteFUNN](https://www.forskningsradet.no/skattefunn/) R&D tax credit must keep a separate project account and obtain attestation from a state-authorized auditor before filing the tax return (Skatteloven § 16-40 and FSFIN § 16-40).

The app compiles the core items auditors check into one structured PDF report:

- **Company & project identification:** Organization number, Research Council project number (`Prosjektnummer`), approved project period, project leader, approved work packages (`arbeidspakker / delmål`) and any other public support.
- **Personnel costs (salary + hours):** Hourly rates are calculated at **1.2 per mille** (`0.0012`) of agreed gross annual salary converted to 100% FTE, capped at **NOK 700/hour** and **1,850 hours** per employee per calendar year. The statutory rate includes payroll taxes and indirect overhead.
- **Purchased R&D & direct costs:** Separate breakdown for approved research institutions, external R&D suppliers and direct materials/equipment (excl. deductible VAT). Single items exceeding **NOK 50,000** are highlighted for explicit auditor itemization.
- **Tax credit summary (19%):** Applies the annual **NOK 25,000,000** per-company cost ceiling and calculates the estimated 19% tax credit alongside total public aid share.

## Quarterly electronic signing in the browser

SkatteFUNN regulations require timesheets to be signed continuously and **at least quarterly** by both the employee and the project leader, with dates recorded.

Sign directly in the browser using electronic confirmation checkboxes per quarter (Q1–Q4). Each sign-off records the signer name, exact UTC date/time and a SHA-256 verification digest of that employee-quarter's hours and salary. Any later edit automatically marks the signature for re-signing.

## Manual mode or live ReAI import

- **Manual mode (no login required):** Enter project details, employee salaries, quarterly or daily hours and direct costs directly in your browser, or load the sample project. Data stays locally in your browser and can be saved and reloaded as JSON between quarters.
- **Import from ReAI:** Connect to ReAI (read-only) and choose a fiscal year and project. The importer loads company registry data, employees with 100% FTE salaries, day-by-day timesheets and project-tagged ledger costs (automatically excluding 5xxx payroll postings because personnel costs use the statutory hourly rate).

Formal SkatteFUNN attestation (ISRS 4400) is submitted by a state-authorized auditor in Altinn together with your annual tax return.
