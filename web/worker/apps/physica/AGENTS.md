# Physica Web

Route /app/physica/. Guides live in web/content/{nb,en}/web-apps/physica/. Physica Desktop and Citrix are separate products with a different period-close integration.

## Reports and API pilot

- Monthly totals from https://help.physica.no/nb/articles/476140-slik-genererer-du-regnskapsrapporter are the booking source. No file uploads or free-text fields.
- API introduction https://help.physica.no/nb/articles/204383-api and platform https://easypractice.net/api/. Reference https://system.easypractice.net/api/index.html requires sign-in. Public platform snapshot https://web.archive.org/web/20260718211007/https://system.easypractice.net/api/index.html.
- Browser module web/apps/shared/physica/import.js uses the v1 invoice list directly. GET https://system.physica.no/api/v1/invoices?order_by_number=desc&page_size=100&page=N with a personal Bearer token scoped to invoices-read. No cookies, redirects, browser storage or server proxy. The token field is unnamed and separate from the preview form. CSP allows this connection only on the Physica page.
- The host returned JSON 401 without credentials and accepted the apps.reai.no CORS preflight. Authenticated schema, token availability and scope remain unverified. Keep this preview-only with fictional data until tested with an authorized test clinic.
- No documented date filter. Iterate to meta.last_page to include older invoices paid this month. Up to 40 pages under the platform's 60 requests/minute limit. Stop on 429, duplicate ids, missing dates or incomplete results. Only full payments are supported. Compare against reports for partial payments, refunds, credits and adjustments.
- Use invoice date for turnover and paid_date for receipts. Skip drafts. Only NOK, non-VAT treatment and gross 25% goods. Use fixed categories and integer øre. Invoice details and credentials stay out of previews and ReAI calls.

## ReAI

Contract https://app.reai.no/agentsapi/public. ReAI login and company selection use the shared HttpOnly session. The booking route reconstructs postings from the four validated report amounts for a completed month and checks company, confirmation and distinct 1579 subaccounts.
- GET /api/general-sub-accounts?accountNumber=1579 for clinic receivables and non-cash payment clearing. Reconcile deposits separately against clearing.
- GET /api/vat-codes verifies 6 for 3220 and gross code 3 for 3000. Cash goes to 1900.
- GET /api/vouchers with startDate and endDate at month end and includeReversed=true checks the exact monthly marker. This cannot catch concurrent submissions, renamed vouchers or imports through other tools.
- POST /api/manual-vouchers posts directly to the ledger with reviewReason. Never auto-retry.

Last verified: 2026-12-19
