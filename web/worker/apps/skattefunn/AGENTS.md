# SkatteFUNN Auditor Reporting

Route `/app/skattefunn/` in the shared Worker. Last verified 2026-12-27. Build with `tools/web/build.py --offline`.

Prepares an auditor-ready Norwegian SkatteFUNN project cost and hours documentation pack (PDF and CSV) with in-browser quarterly electronic sign-off by employee and project leader. Works in both **manual mode** (entirely local in the browser without connecting to ReAI) and **ReAI import mode** (read-only import of company metadata, projects, employees, 100% FTE salaries, daily timesheets, and project-tagged general ledger costs).

## Regulatory authority and statutory rules

- **Legal basis**: Skatteloven § 16-40 and Forskrift til utfylling og gjennomføring mv. av skatteloven (FSFIN § 16-40), administered by [Norges forskningsråd](https://www.forskningsradet.no/skattefunn/) and [Skatteetaten](https://www.skatteetaten.no/bedrift-og-organisasjon/skatt/skattemelding-naringsdrivende/fradrag/skattefunn/).
- **Personnel hourly rate (FSFIN § 16-40-6)**: Calculated as `1.2 per mille` (`0.0012`) of agreed actual gross annual salary converted to a 100% full-time position, capped at **NOK 700/hour**. This statutory rate covers both salary and general indirect overhead (social security, pension, rent, utilities, IT); do not add general overhead separately.
- **Annual hour cap**: Maximum **1,850 hours** per employee (or hired personnel from related parties) per calendar year across SkatteFUNN projects.
- **Annual cost cap & tax credit**: Eligible project costs are capped at **NOK 25,000,000** per company per income year. The tax credit is **19%** of eligible costs within the cap (max NOK 4,750,000/year). Other public support must be disclosed to verify EØS/GBER cumulative state-aid limits.
- **Direct costs & > NOK 50,000 specification**: Actual direct costs (purchased R&D from approved research institutions, external R&D suppliers, direct materials/consumables/equipment excl. deductible VAT) are documented separately; single items over **NOK 50,000** are flagged for explicit auditor itemization.
- **Quarterly timesheet signing**: Timesheets must be kept day-by-day linked to approved work packages (`arbeidspakker / delmål`) and signed continuously, **at least quarterly**, by both the employee and the project leader with dates recorded. Electronic checkbox sign-off in this tool records signer name, UTC timestamp and a SHA-256 verification hash of that employee-quarter's hours, salary and entries, and flags stale signatures if data is modified afterwards.
- **Auditor attestation**: Every company claiming SkatteFUNN must obtain attestation from a state-authorized auditor (ISRS 4400) submitted in Altinn with the tax return (formerly RF-1053, now integrated into the tax return's R&D topic). This tool generates supporting documentation for the auditor and does not file directly to Altinn or Forskningsrådet.

## ReAI Public API boundaries

Read-only integration via `worker/lib/reai.js` using the shared HttpOnly session cookie:

- `GET /api/company-settings` — legal company name and organization number.
- `GET /api/projects` (`reaiAll`, `query: { hierarchy: 'all' }`) — project list, metadata and sub-projects mapped to work packages.
- `GET /api/employees` (`reaiAll`) and `GET /api/employees/{id}` — employee names, emails and latest employment line (`annualSalary` at 100% FTE, or derived from `hourlyWage * fullTimeHoursPerWeek * 52`). Subrequests are capped to stay safely within Worker limits.
- `GET /api/timesheets` (`startDate`, `endDate`, optional `projectId`) — day-by-day project time entries.
- `GET /api/ledger/general` (`startDate`, `endDate`, `accountFrom: '4000'`, `accountTo: '7999'`, optional `projectId`) — project-tagged costs; 5xxx payroll postings are excluded from direct costs (with a reconciliation summary note) because own personnel use the statutory hourly rate.

No writes are performed to ReAI. In manual mode, no salary, hour or cost data leaves the browser.

## Verification

- `npm --prefix web test` tests statutory rate/hour/annual caps, quarterly sign-off hash integrity and tamper detection, multi-page PDF structure/offsets/Norwegian WinAnsi characters, CSV export and Worker endpoints (`test/skattefunn.test.mjs`).
- Keep catalog pages in `web/content/{en,nb}/web-apps/skattefunn/` aligned.
