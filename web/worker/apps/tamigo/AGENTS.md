# Tamigo

Route `/app/tamigo/`. Docs pages: `web/content/{nb,en}/web-apps/tamigo/index.md`.

Fetches worked shifts from the Tamigo timesheet and posts them one by one to ReAI Timesheets for one chosen
ReAI employee and project.

## Vendor docs

Tamigo maintains the [Swagger API reference](https://api.tamigo.com/api-docs/index.html?url=/api-docs/swagger.json)
and the [machine-readable specification](https://api.tamigo.com/api-docs/swagger.json).

## API version

REST API v2 on `https://api.tamigo.com/v2`. Live Tamigo data comes through the API only.

## Auth

Administrator creates an application key under Configuration → Web Services (API). The customer enters the
application name and key. `POST /v2/Login/Application` with `{ Name, Key }` returns `SessionToken`, sent as
header `x-tamigo-token`. One login per fetch. Never stored.

## Endpoints

`GET /v2/Attendance/CheckInOutOverview/?startDate=yyyy-MM-dd&endDate=yyyy-MM-dd&departmentId=all`.
Returns an array of `EmployeeHoursDetailRow` with no pagination. Fields used are `Date` (read as the local
calendar date), `ActualShiftHours`, `EmployeeName`, `EmployeeId`, `WageSystemKey`, `DepartmentName`,
`ActualShiftText` and `ActualShiftComment`. The endpoint filters dates and departments. The app filters
employees by name, ID or payroll number.

## Budget

- Fetch: 2 subrequests (login + overview). Range guard 93 days (docs state no maximum).
- Post one shift: `GET /api/timesheets?employeeId&startDate&endDate` (same day) + `POST /api/timesheets`. 2.
- Page load: `GET /api/employees` + `GET /api/projects?archived=false` (1 per 200 projects).
- No rate limit documented; no retry logic.

## ReAI endpoints

`GET /api/employees`, `GET /api/projects`, `GET /api/timesheets`, `POST /api/timesheets`.

## Mapping

- One timesheet entry per shift: date, `ActualShiftHours` rounded to 2 decimals (0.01 to 24), comment
  `[Tamigo] <department> · <shift text> · <comment>`, chosen project.
- Rows from several Tamigo employees cannot be posted (all would land on one ReAI employee); the customer
  must filter to one employee.
- Duplicate check: an entry for the same employee, date, hours and comment is reported as already logged.

## Caveats

- Not tested against a live tenant. `ActualShiftHours` is assumed to exclude breaks, as in the Timesheet.
- Shifts with zero actual hours (planned only) are skipped.

## Rules

- Use only documented endpoints, auth, parameters and fields; prefer the newest API version and server-side filtering and paging.
- Provider credentials are used for one request and never stored.
- Vouchers use `pairVoucherRows` (`web/worker/lib/voucher-rows.js`) and real VAT codes from `GET /api/vat-codes`; never VAT code 0 plus a manual 2700 line.
- Update this file when the API version, endpoints or caveats change.

Last verified against Swagger: 2026-11-30
