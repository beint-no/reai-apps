// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, jsonResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiRequest } from '../../lib/reai.js';
import { appShell, reaiBadge, reaiCard } from '../../lib/ui.js';

/** @typedef {import('../../lib/types.d.ts').Env} Env */
/** @typedef {import('../../lib/types.d.ts').SessionData} Session */

const BASE = '/app/skattefunn';
const CLIENT = { clientId: 'reai-skattefunn-web', clientName: 'ReAI SkatteFUNN Reporting' };
const TITLE = 'SkatteFUNN Auditor Report';
const LEAD = 'Calculate eligible SkatteFUNN personnel and project costs, collect quarterly electronic sign-offs in your browser, and download an auditor-ready PDF report. Works in manual mode without an account or imports live data from ReAI.';
const SOURCE = 'https://github.com/beint-no/reai-apps/tree/main/web/worker/apps/skattefunn';
const MAX_SUBPROJECTS = 10;
const MAX_EMPLOYEE_DETAILS = 20;

/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   number?: string | null,
 *   description?: string | null,
 *   parentId?: number | null,
 *   startDate?: string | null,
 *   endDate?: string | null,
 *   responsibleEmployeeId?: number | null,
 *   responsibleUserName?: string | null,
 *   archived?: boolean,
 * }} ReaiProject
 */

/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   email?: string | null,
 * }} ReaiEmployeeSummary
 */

/**
 * @typedef {{
 *   annualSalary?: number | null,
 *   hourlyWage?: number | null,
 *   fullTimeHoursPerWeek?: number | null,
 *   percentage?: number | null,
 *   lastSalaryChangeDate?: string | null,
 * }} ReaiEmploymentLine
 */

/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   email?: string | null,
 *   employmentRelations?: Array<{
 *     startDate?: string,
 *     endDate?: string | null,
 *     employmentLines?: ReaiEmploymentLine[],
 *   }>,
 * }} ReaiEmployeeDetail
 */

/**
 * @typedef {{
 *   id?: number | null,
 *   date: string,
 *   employeeId: number,
 *   hours?: number,
 *   projectId?: number | null,
 *   projectName?: string | null,
 *   activityCode?: string | null,
 *   comment?: string | null,
 * }} ReaiTimesheetEntry
 */

/**
 * @typedef {{
 *   accountNumber: string,
 *   accountName: string,
 *   postings: Array<{
 *     postingId: number,
 *     date: string,
 *     amount: number,
 *     description?: string | null,
 *     supplierName?: string | null,
 *     voucherNumber?: string | null,
 *     projectId?: number | null,
 *     projectName?: string | null,
 *   }>,
 * }} ReaiLedgerAccount
 */

/**
 * Extracts agreed 100% FTE annual salary and position percentage from ReAI employee details.
 * Per ReAI's API contract, `annualSalary` is already stored at 100% FTE.
 * @param {ReaiEmployeeDetail} detail
 * @returns {{ annualSalaryFte: number, ftePercent: number }}
 */
export function extractEmployeeSalary(detail) {
  const relations = Array.isArray(detail.employmentRelations) ? detail.employmentRelations : [];
  const sortedRels = [...relations].sort((a, b) => String(b.startDate ?? '').localeCompare(String(a.startDate ?? '')));
  for (const rel of sortedRels) {
    const lines = Array.isArray(rel.employmentLines) ? rel.employmentLines : [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;
      const pct = Number(line.percentage);
      const ftePercent = Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct : 100;
      const annual = Number(line.annualSalary);
      if (Number.isFinite(annual) && annual > 0) {
        return { annualSalaryFte: Math.round(annual * 100) / 100, ftePercent };
      }
      const hourly = Number(line.hourlyWage);
      if (Number.isFinite(hourly) && hourly > 0) {
        const weekly = Number(line.fullTimeHoursPerWeek);
        const hrsWeek = Number.isFinite(weekly) && weekly > 0 ? weekly : 37.5;
        return { annualSalaryFte: Math.round(hourly * hrsWeek * 52 * 100) / 100, ftePercent };
      }
    }
  }
  return { annualSalaryFte: 0, ftePercent: 100 };
}

/**
 * Classifies a Norwegian standard chart of accounts (NS 4102) cost account into a SkatteFUNN category.
 * @param {string} accountNumber
 * @returns {'approved_research' | 'external_rd' | 'materials_equipment'}
 */
export function classifyAccount(accountNumber) {
  const code = String(accountNumber || '').trim();
  if (/^(45|67)/.test(code)) return 'external_rd';
  return 'materials_equipment';
}

/** @param {string} dateStr @returns {'Q1' | 'Q2' | 'Q3' | 'Q4'} */
function quarterFromDate(dateStr) {
  const month = Number(String(dateStr || '').slice(5, 7));
  if (month >= 10) return 'Q4';
  if (month >= 7) return 'Q3';
  if (month >= 4) return 'Q2';
  return 'Q1';
}

/** @param {Session | null} session @param {ReaiProject[]} initialProjects */
function renderPage(session, initialProjects) {
  const currentYear = new Date().getUTCFullYear();
  const years = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];
  const connectedTenant = session && session.tenantId > 0
    ? session.tenants.find((t) => t.id === session.tenantId)
    : null;

  const body = html`
    <section class="app-intro">
      <p class="eyebrow">NORWAY · SKATTEFUNN · SKATTELOVEN § 16-40</p>
      <h1>${TITLE}</h1>
      <p class="lead">${LEAD}</p>
    </section>

    <div class="stack sf-root" id="sf-app" data-default-year="${currentYear}">
      <div class="sf-toolbar">
        <div class="sf-mode-pills" role="group" aria-label="Data mode">
          <button type="button" class="sf-pill" id="sf-mode-manual" aria-pressed="true">Manual mode (no login)</button>
          <button type="button" class="sf-pill" id="sf-mode-reai" aria-pressed="false">Import from ReAI</button>
        </div>
        <div class="sf-toolbar-actions">
          <button type="button" class="button secondary" id="sf-load-sample">Load sample project</button>
          <button type="button" class="button secondary" id="sf-save-json">Save JSON</button>
          <label class="button secondary sf-file-btn" for="sf-load-json">Load JSON<input id="sf-load-json" class="sr-file" type="file" accept=".json,application/json"></label>
          <button type="button" class="button secondary" id="sf-reset">New blank</button>
        </div>
      </div>

      <div id="sf-banner" class="sf-banner" role="status" aria-live="polite" hidden></div>

      <section id="sf-reai-section" class="stack" hidden>
        ${renderConnectPanel(session, CLIENT)}
        ${reaiCard({
          eyebrow: 'READ-ONLY IMPORT FROM REAI',
          title: 'Pull employees, salaries, timesheets and project costs',
          badge: reaiBadge({ text: connectedTenant ? connectedTenant.companyName : 'Optional', tone: connectedTenant ? 'success' : 'neutral' }),
          body: html`
            <p class="muted-note">Select a fiscal year and optional ReAI project. The importer reads company info, active employees with 100% FTE salaries, day-by-day timesheets and project-tagged costs (excluding 5xxx payroll postings, which are replaced by the statutory 1.2‰ rate). Nothing is written to ReAI.</p>
            <div class="mapping-grid">
              <div class="field">
                <label for="sf-reai-year">Fiscal year</label>
                <select id="sf-reai-year">
                  ${years.map((yr) => html`<option value="${yr}"${yr === currentYear ? html` selected` : ''}>${yr}</option>`)}
                </select>
              </div>
              <div class="field">
                <label for="sf-reai-project">ReAI project</label>
                <select id="sf-reai-project">
                  <option value="0">${initialProjects.length ? 'All projects / company-wide' : 'Connect to ReAI to load projects'}</option>
                  ${initialProjects.map((p) => html`<option value="${p.id}">${p.number ? `${p.number} · ` : ''}${p.name}</option>`)}
                </select>
              </div>
            </div>
            <div class="inline-row">
              <button type="button" class="button primary" id="sf-reai-import-btn">Import data into report</button>
              <button type="button" class="button secondary" id="sf-reai-refresh-btn">Refresh ReAI projects</button>
              <span id="sf-reai-status" class="muted-note" role="status"></span>
            </div>
          `,
        })}
      </section>

      <section class="sf-kpis" id="sf-kpis" aria-label="SkatteFUNN live totals">
        <div class="sf-kpi">
          <span class="sf-kpi-label">Eligible hours</span>
          <strong class="sf-kpi-value" id="sf-kpi-hours">0,00 h</strong>
          <span class="sf-kpi-detail" id="sf-kpi-hours-sub">Max 1 850 h / employee</span>
        </div>
        <div class="sf-kpi">
          <span class="sf-kpi-label">Personnel costs</span>
          <strong class="sf-kpi-value" id="sf-kpi-personnel">NOK 0,00</strong>
          <span class="sf-kpi-detail">1.2‰ of 100% FTE (max 700/h)</span>
        </div>
        <div class="sf-kpi">
          <span class="sf-kpi-label">Purchased R&amp;D &amp; direct</span>
          <strong class="sf-kpi-value" id="sf-kpi-direct">NOK 0,00</strong>
          <span class="sf-kpi-detail" id="sf-kpi-direct-sub">0 items &gt; NOK 50 000</span>
        </div>
        <div class="sf-kpi sf-kpi-accent">
          <span class="sf-kpi-label">Estimated tax credit (19%)</span>
          <strong class="sf-kpi-value" id="sf-kpi-credit">NOK 0,00</strong>
          <span class="sf-kpi-detail" id="sf-kpi-credit-sub">Base: NOK 0,00 (cap 25M)</span>
        </div>
        <div class="sf-kpi">
          <span class="sf-kpi-label">Quarterly sign-offs</span>
          <strong class="sf-kpi-value" id="sf-kpi-signs">0 / 0</strong>
          <span class="sf-kpi-detail" id="sf-kpi-signs-sub">Employee + project leader</span>
        </div>
      </section>

      ${reaiCard({
        eyebrow: 'STEP 1 · PROJECT & COMPANY',
        title: 'Project and company identification',
        badge: reaiBadge({ text: 'Required by auditor', tone: 'accent' }),
        body: html`
          <div class="sf-grid-3">
            <div class="field">
              <label for="sf-company-name">Company name</label>
              <input id="sf-company-name" type="text" placeholder="Example Tech AS" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-org-number">Organization number (9 digits)</label>
              <input id="sf-org-number" type="text" inputmode="numeric" maxlength="12" placeholder="923456789" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-fiscal-year">Fiscal / income year</label>
              <input id="sf-fiscal-year" type="number" min="2015" max="2099" value="${currentYear}">
            </div>
            <div class="field">
              <label for="sf-project-number">Research Council project no. (Prosjektnummer)</label>
              <input id="sf-project-number" type="text" placeholder="354210" autocomplete="off">
            </div>
            <div class="field sf-span-2">
              <label for="sf-project-title">Approved project title</label>
              <input id="sf-project-title" type="text" placeholder="Short title from Forskningsradet approval" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-approved-start">Approved period start</label>
              <input id="sf-approved-start" type="date" value="${currentYear}-01-01">
            </div>
            <div class="field">
              <label for="sf-approved-end">Approved period end</label>
              <input id="sf-approved-end" type="date" value="${currentYear}-12-31">
            </div>
            <div class="field">
              <label for="sf-reai-ref">Project account / ledger code</label>
              <input id="sf-reai-ref" type="text" placeholder="e.g. PRJ-354210" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-leader-name">Project leader (signs timesheets)</label>
              <input id="sf-leader-name" type="text" placeholder="Full name" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-leader-email">Project leader email (optional)</label>
              <input id="sf-leader-email" type="text" placeholder="leader@company.no" autocomplete="off">
            </div>
            <div class="field">
              <label for="sf-other-support">Other public support (NOK)</label>
              <input id="sf-other-support" type="number" min="0" step="0.01" value="0">
            </div>
            <div class="field sf-span-3">
              <label for="sf-other-support-src">Other public support source (e.g. Innovasjon Norge, EU, regional grants)</label>
              <input id="sf-other-support-src" type="text" placeholder="Leave blank if no other public grants cover these costs" autocomplete="off">
            </div>
          </div>

          <div class="sf-subblock">
            <div class="sf-subhead">
              <h3>Approved work packages (Arbeidspakker / delmål)</h3>
              <button type="button" class="button secondary sf-btn-sm" id="sf-add-wp">+ Add work package</button>
            </div>
            <div id="sf-wp-list" class="sf-wp-list"></div>
          </div>

          <div class="field">
            <label for="sf-auditor-notes">Project accounting &amp; reconciliation notes for auditor</label>
            <textarea id="sf-auditor-notes" rows="2" placeholder="Optional notes on ledger reconciliation, separate project code, or special items"></textarea>
          </div>
          <p id="sf-excluded-payroll" class="muted-note" hidden></p>
        `,
      })}

      ${reaiCard({
        eyebrow: 'STEP 2 · PERSONNEL COSTS (SALARY + HOURS)',
        title: 'Employees and quarterly hours',
        badge: reaiBadge({ text: '1.2‰ · max 700 NOK/h · max 1 850 h/yr', tone: 'neutral' }),
        body: html`
          <p class="muted-note">Enter each employee’s agreed gross annual salary converted to <strong>100% FTE</strong> (per FSFIN § 16-40-6). The hourly rate is automatically calculated as 1.2‰ capped at NOK 700/h, and annual hours are capped at 1,850 h per person. Enter Q1–Q4 hours directly in manual mode, or add day-by-day entries below (which automatically total into each quarter).</p>
          <div class="table-wrap">
            <table class="data-table sf-emp-table">
              <thead>
                <tr>
                  <th>Employee &amp; kind</th>
                  <th class="num">100% FTE salary (NOK)</th>
                  <th class="num">FTE %</th>
                  <th class="num">Rate (max 700)</th>
                  <th class="num">Q1 h</th>
                  <th class="num">Q2 h</th>
                  <th class="num">Q3 h</th>
                  <th class="num">Q4 h</th>
                  <th class="num">Eligible h</th>
                  <th class="num">Eligible cost</th>
                  <th>Remove</th>
                </tr>
              </thead>
              <tbody id="sf-emp-tbody"></tbody>
            </table>
          </div>
          <div class="inline-row">
            <button type="button" class="button secondary" id="sf-add-emp">+ Add employee</button>
            <details class="subtle-details sf-calc-details">
              <summary>Part-time salary → 100% FTE helper</summary>
              <div class="inline-row sf-calc-row">
                <div class="field"><label for="sf-conv-actual">Actual part-time salary (NOK)</label><input id="sf-conv-actual" type="number" min="0" step="1000" placeholder="400000"></div>
                <div class="field"><label for="sf-conv-pct">Position %</label><input id="sf-conv-pct" type="number" min="1" max="100" step="1" value="80"></div>
                <p id="sf-conv-out" class="muted-note">Enter salary and position % to calculate 100% FTE salary and SkatteFUNN hourly rate.</p>
              </div>
            </details>
          </div>
        `,
      })}

      ${reaiCard({
        eyebrow: 'STEP 3 · QUARTERLY ELECTRONIC SIGNING (IN BROWSER)',
        title: 'Quarterly sign-off by employee and project leader',
        badge: reaiBadge({ text: 'Required at least quarterly', tone: 'warn' }),
        body: html`
          <p class="muted-note">SkatteFUNN rules (FSFIN § 16-40) require timesheets to be signed continuously and <strong>at least once per quarter</strong> by both the employee and the project leader, with dates recorded. Ticking an electronic sign-off checkbox below stamps the signer name, exact UTC date/time and a SHA-256 verification hash of that quarter’s hours and salary. If hours or salary change later, the signature is flagged for re-signing.</p>
          <div class="sf-quarter-tabs" role="group" aria-label="Filter signing by quarter">
            <button type="button" class="sf-pill sf-q-tab" data-quarter="ALL" aria-pressed="true">All quarters</button>
            <button type="button" class="sf-pill sf-q-tab" data-quarter="Q1" aria-pressed="false">Q1 (Jan–Mar)</button>
            <button type="button" class="sf-pill sf-q-tab" data-quarter="Q2" aria-pressed="false">Q2 (Apr–Jun)</button>
            <button type="button" class="sf-pill sf-q-tab" data-quarter="Q3" aria-pressed="false">Q3 (Jul–Sep)</button>
            <button type="button" class="sf-pill sf-q-tab" data-quarter="Q4" aria-pressed="false">Q4 (Oct–Dec)</button>
          </div>
          <div id="sf-sign-panels" class="stack-sm"></div>
        `,
      })}

      ${reaiCard({
        eyebrow: 'STEP 4 · DAILY TIMESHEET LOG (OPTIONAL IN MANUAL MODE · AUTO FROM REAI)',
        title: 'Day-by-day timesheets linked to work packages',
        badge: reaiBadge({ text: 'Included as PDF appendix', tone: 'neutral' }),
        body: html`
          <details id="sf-daily-details">
            <summary class="sf-details-summary">Manage daily timesheet entries (<span id="sf-daily-count">0</span> entries)</summary>
            <div class="stack-sm">
              <p class="muted-note">When daily entries exist for an employee in a quarter, that quarter’s hours are automatically summed from this log and included as a day-by-day appendix in the auditor PDF. You can add rows below, import from ReAI, or upload a CSV (<code>Date;Employee;WorkPackage;Description;Hours</code>).</p>
              <div class="sf-daily-add">
                <div class="field"><label for="sf-de-date">Date</label><input id="sf-de-date" type="date" value="${currentYear}-01-15"></div>
                <div class="field"><label for="sf-de-emp">Employee</label><select id="sf-de-emp"></select></div>
                <div class="field"><label for="sf-de-wp">Work package</label><input id="sf-de-wp" type="text" placeholder="AP1"></div>
                <div class="field sf-de-desc"><label for="sf-de-desc">R&amp;D activity description</label><input id="sf-de-desc" type="text" placeholder="What R&D work was performed"></div>
                <div class="field sf-de-hrs"><label for="sf-de-hours">Hours</label><input id="sf-de-hours" type="number" min="0.25" max="24" step="0.25" value="7.5"></div>
                <button type="button" class="button secondary" id="sf-de-add">Add entry</button>
              </div>
              <div class="inline-row">
                <label class="button secondary sf-btn-sm sf-file-btn" for="sf-de-csv">Import daily CSV<input id="sf-de-csv" class="sr-file" type="file" accept=".csv,text/csv"></label>
                <button type="button" class="button secondary sf-btn-sm" id="sf-de-clear">Clear daily entries</button>
              </div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Quarter</th>
                      <th>Employee</th>
                      <th>Work pkg</th>
                      <th>Description</th>
                      <th class="num">Hours</th>
                      <th>Remove</th>
                    </tr>
                  </thead>
                  <tbody id="sf-daily-tbody"></tbody>
                </table>
              </div>
            </div>
          </details>
        `,
      })}

      ${reaiCard({
        eyebrow: 'STEP 5 · PURCHASED R&D & DIRECT PROJECT COSTS',
        title: 'External R&D, materials and direct costs (excl. VAT)',
        badge: reaiBadge({ text: 'Items > NOK 50 000 flagged', tone: 'neutral' }),
        body: html`
          <p class="muted-note">Record actual direct costs booked to the SkatteFUNN project (purchased R&amp;D from approved research institutions, external R&amp;D suppliers, direct materials or equipment, excl. deductible VAT). Do <strong>not</strong> include general overhead (rent, electricity, IT, payroll taxes), which is already covered by the 1.2‰ employee hourly rate.</p>
          <div class="table-wrap">
            <table class="data-table sf-cost-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Supplier</th>
                  <th>Voucher / inv.</th>
                  <th>Account</th>
                  <th>WP</th>
                  <th>Description</th>
                  <th class="num">NOK (excl. VAT)</th>
                  <th>Remove</th>
                </tr>
              </thead>
              <tbody id="sf-cost-tbody"></tbody>
            </table>
          </div>
          <div class="inline-row">
            <button type="button" class="button secondary" id="sf-add-cost">+ Add direct cost</button>
          </div>
        `,
      })}

      ${reaiCard({
        eyebrow: 'STEP 6 · AUDITOR REPORT EXPORT',
        title: 'Review readiness and generate auditor PDF',
        badge: reaiBadge({ text: 'Client-side PDF · Private', tone: 'success' }),
        body: html`
          <div id="sf-readiness" class="sf-readiness"></div>
          <ul id="sf-warnings" class="sf-warnings" hidden></ul>
          <div class="inline-row sf-export-actions">
            <button type="button" class="button primary" id="sf-download-pdf">Download auditor PDF ↓</button>
            <button type="button" class="button secondary" id="sf-preview-pdf">Preview PDF pages</button>
            <button type="button" class="button secondary" id="sf-download-csv">Download CSV workpaper</button>
            <button type="button" class="button secondary" id="sf-export-json">Save JSON backup</button>
          </div>
          <p class="muted-note">The PDF is generated directly in your browser. In manual mode, salaries and project numbers never leave your device. Formal SkatteFUNN attestation is submitted by a state-authorized auditor in Altinn together with your annual tax return.</p>
        `,
      })}

      <div class="inline-row">
        <a href="/en/web-apps/skattefunn/">Guide &amp; SkatteFUNN rules</a>
        <a href="https://www.forskningsradet.no/skattefunn/" target="_blank" rel="noopener">Forskningsrådet SkatteFUNN ↗</a>
        <a href="https://www.skatteetaten.no/bedrift-og-organisasjon/skatt/skattemelding-naringsdrivende/fradrag/skattefunn/" target="_blank" rel="noopener">Skatteetaten rules ↗</a>
        <a href="${SOURCE}">Open-source code ↗</a>
      </div>
    </div>

    <dialog id="sf-pdf-dialog" class="sf-pdf-dialog" aria-labelledby="sf-pdf-dialog-title">
      <div class="sf-pdf-dialog-head">
        <strong id="sf-pdf-dialog-title">Auditor PDF preview</strong>
        <div class="inline-row">
          <button type="button" class="button primary sf-btn-sm" id="sf-dialog-download">Download PDF ↓</button>
          <button type="button" class="button secondary sf-btn-sm" id="sf-dialog-close">Close ×</button>
        </div>
      </div>
      <div id="sf-pdf-pages" class="sf-pdf-pages"></div>
    </dialog>

    <script type="module" src="/app/shared/skattefunn/app.js"></script>
  `;

  return htmlResponse(appShell({
    title: TITLE,
    description: LEAD,
    activePath: `${BASE}/`,
    extraStyles: ['/app/shared/skattefunn/style.css'],
    body,
  }));
}

/**
 * Fetches live project, employee salary, timesheet and direct cost data from ReAI for a SkatteFUNN project.
 * @param {Env} env
 * @param {{ token: string, tenantId: number }} auth
 * @param {number} fiscalYear
 * @param {number} projectId
 */
async function importFromReai(env, auth, fiscalYear, projectId) {
  const startDate = `${fiscalYear}-01-01`;
  const endDate = `${fiscalYear}-12-31`;

  const [companySettings, allProjects, allEmployees] = await Promise.all([
    /** @type {Promise<{ company?: { name?: string, organizationNumber?: string | null } }>} */ (
      reaiRequest(env, '/api/company-settings', auth)
    ),
    /** @type {Promise<ReaiProject[]>} */ (
      reaiAll(env, '/api/projects', { ...auth, query: { hierarchy: 'all' } })
    ),
    /** @type {Promise<ReaiEmployeeSummary[]>} */ (
      reaiAll(env, '/api/employees', auth)
    ),
  ]);

  const selectedProject = projectId > 0 ? allProjects.find((p) => p.id === projectId) ?? null : null;
  const subProjects = selectedProject
    ? allProjects.filter((p) => p.parentId === selectedProject.id).slice(0, MAX_SUBPROJECTS)
    : [];
  const projectIdsToQuery = selectedProject ? [selectedProject.id, ...subProjects.map((p) => p.id)] : [];

  // Fetch day-by-day timesheets for the selected project (+ sub-projects) or company-wide
  /** @type {ReaiTimesheetEntry[]} */
  const timesheets = [];
  if (projectIdsToQuery.length > 0) {
    const batches = await Promise.all(
      projectIdsToQuery.map((pid) =>
        /** @type {Promise<ReaiTimesheetEntry[]>} */ (
          reaiRequest(env, '/api/timesheets', {
            ...auth,
            query: { startDate, endDate, projectId: String(pid) },
          })
        ),
      ),
    );
    for (const batch of batches) {
      if (Array.isArray(batch)) timesheets.push(...batch);
    }
  } else {
    const batch = /** @type {ReaiTimesheetEntry[]} */ (
      await reaiRequest(env, '/api/timesheets', {
        ...auth,
        query: { startDate, endDate },
      })
    );
    if (Array.isArray(batch)) timesheets.push(...batch);
  }

  // Prioritize fetching salary details for employees who logged hours, then remaining employees up to cap.
  const activeEmpIds = new Set(timesheets.filter((t) => Number(t.hours) > 0).map((t) => t.employeeId));
  const prioritized = [
    ...allEmployees.filter((e) => activeEmpIds.has(e.id)),
    ...allEmployees.filter((e) => !activeEmpIds.has(e.id)),
  ].slice(0, MAX_EMPLOYEE_DETAILS);

  /** @type {Map<number, ReaiEmployeeDetail>} */
  const empDetailMap = new Map();
  const detailResults = await Promise.allSettled(
    prioritized.map((emp) =>
      /** @type {Promise<ReaiEmployeeDetail>} */ (
        reaiRequest(env, `/api/employees/${emp.id}`, auth)
      ),
    ),
  );
  detailResults.forEach((res, idx) => {
    const emp = prioritized[idx];
    if (res.status === 'fulfilled' && emp) {
      empDetailMap.set(emp.id, res.value);
    }
  });

  // Fetch project-tagged direct costs from general ledger (accounts 4000-7999)
  /** @type {ReaiLedgerAccount[]} */
  const ledgerAccounts = [];
  if (projectIdsToQuery.length > 0) {
    const ledgerBatches = await Promise.all(
      projectIdsToQuery.map((pid) =>
        /** @type {Promise<{ accounts?: ReaiLedgerAccount[] }>} */ (
          reaiRequest(env, '/api/ledger/general', {
            ...auth,
            query: { startDate, endDate, accountFrom: '4000', accountTo: '7999', projectId: String(pid) },
          })
        ),
      ),
    );
    for (const b of ledgerBatches) {
      if (Array.isArray(b.accounts)) ledgerAccounts.push(...b.accounts);
    }
  } else {
    const ledger = /** @type {{ accounts?: ReaiLedgerAccount[] }} */ (
      await reaiRequest(env, '/api/ledger/general', {
        ...auth,
        query: { startDate, endDate, accountFrom: '4000', accountTo: '7999' },
      })
    );
    if (Array.isArray(ledger.accounts)) ledgerAccounts.push(...ledger.accounts);
  }

  // Work packages from sub-projects or project activities
  const workPackages = subProjects.length > 0
    ? subProjects.map((sp, idx) => ({
        id: `wp-${sp.id}`,
        code: sp.number?.trim() || `AP${idx + 1}`,
        title: sp.name,
      }))
    : [
        { id: 'wp-1', code: 'AP1', title: selectedProject ? selectedProject.name : 'R&D work package 1' },
      ];
  const wpCodeByProjectId = new Map(subProjects.map((sp, idx) => [sp.id, sp.number?.trim() || `AP${idx + 1}`]));

  // Build employee list (those with hours or loaded details)
  const relevantEmployees = activeEmpIds.size > 0
    ? allEmployees.filter((e) => activeEmpIds.has(e.id))
    : prioritized;

  const employees = relevantEmployees.map((emp) => {
    const detail = empDetailMap.get(emp.id);
    const { annualSalaryFte, ftePercent } = detail ? extractEmployeeSalary(detail) : { annualSalaryFte: 0, ftePercent: 100 };
    return {
      id: `reai-emp-${emp.id}`,
      name: emp.name,
      email: emp.email ?? '',
      kind: /** @type {const} */ ('employee'),
      annualSalaryFte,
      ftePercent,
      quarterHours: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
      reaiEmployeeId: emp.id,
    };
  });

  // Deduplicate timesheet entries by id or composite key
  const seenTs = new Set();
  const dailyEntries = [];
  for (const t of timesheets) {
    const hours = Number(t.hours ?? 0);
    if (!Number.isFinite(hours) || hours <= 0) continue;
    const dedupKey = t.id ? `id:${t.id}` : `${t.date}:${t.employeeId}:${t.projectId ?? 0}:${hours}:${t.comment ?? ''}`;
    if (seenTs.has(dedupKey)) continue;
    seenTs.add(dedupKey);
    const wp = (t.projectId && wpCodeByProjectId.get(t.projectId)) || t.activityCode?.trim() || workPackages[0]?.code || 'AP1';
    dailyEntries.push({
      id: t.id ? `reai-ts-${t.id}` : `reai-ts-${dailyEntries.length + 1}`,
      date: t.date,
      employeeId: `reai-emp-${t.employeeId}`,
      workPackage: wp,
      description: String(t.comment ?? '').trim() || t.projectName || 'Project R&D work',
      hours: Math.round(hours * 100) / 100,
    });
  }

  // Deduplicate ledger postings; exclude 5xxx payroll accounts (replaced by statutory 1.2‰ hourly rate)
  const seenPostings = new Set();
  const directCosts = [];
  let excludedPayrollCount = 0;
  let excludedPayrollSum = 0;

  for (const acc of ledgerAccounts) {
    const isPayroll = /^5/.test(acc.accountNumber);
    for (const p of acc.postings ?? []) {
      if (seenPostings.has(p.postingId)) continue;
      seenPostings.add(p.postingId);
      const amount = Math.round(Number(p.amount ?? 0) * 100) / 100;
      if (amount === 0) continue;
      if (isPayroll) {
        excludedPayrollCount++;
        excludedPayrollSum = Math.round((excludedPayrollSum + amount) * 100) / 100;
        continue;
      }
      directCosts.push({
        id: `reai-post-${p.postingId}`,
        date: p.date,
        quarter: quarterFromDate(p.date),
        category: classifyAccount(acc.accountNumber),
        supplier: String(p.supplierName ?? '').trim(),
        voucherRef: String(p.voucherNumber ?? '').trim(),
        accountNumber: acc.accountNumber,
        workPackage: (p.projectId && wpCodeByProjectId.get(p.projectId)) || workPackages[0]?.code || '',
        description: String(p.description ?? '').trim() || acc.accountName,
        amountNok: amount,
      });
    }
  }

  const responsibleEmp = selectedProject?.responsibleEmployeeId
    ? allEmployees.find((e) => e.id === selectedProject.responsibleEmployeeId)
    : null;
  const leaderName = responsibleEmp?.name ?? selectedProject?.responsibleUserName ?? '';
  const leaderEmail = responsibleEmp?.email ?? '';

  return {
    version: 1,
    mode: 'reai',
    fiscalYear,
    companyName: companySettings.company?.name ?? '',
    orgNumber: companySettings.company?.organizationNumber ?? '',
    projectNumber: selectedProject?.number ?? '',
    projectTitle: selectedProject?.name ?? '',
    approvedStart: selectedProject?.startDate || startDate,
    approvedEnd: selectedProject?.endDate || endDate,
    projectLeaderName: leaderName,
    projectLeaderEmail: leaderEmail,
    reaiProjectRef: selectedProject
      ? `${selectedProject.number ? `${selectedProject.number} · ` : ''}${selectedProject.name}`
      : 'Company-wide ReAI import',
    otherPublicSupportNok: 0,
    otherPublicSupportSource: '',
    auditorNotes: '',
    excludedPayrollNote: excludedPayrollCount > 0
      ? `Excluded ${excludedPayrollCount} booked 5xxx payroll posting(s) totalling NOK ${excludedPayrollSum.toFixed(2)} from direct costs because own personnel are calculated using the statutory 1.2‰ hourly rate (max NOK 700/h) per FSFIN § 16-40-6.`
      : '',
    workPackages,
    employees,
    dailyEntries,
    directCosts,
    signatures: {},
    meta: {
      importedAt: new Date().toISOString(),
      employeeCount: employees.length,
      dailyEntryCount: dailyEntries.length,
      directCostCount: directCosts.length,
      excludedPayrollCount,
    },
  };
}

/**
 * Handles /app/skattefunn/* routes.
 * @param {Request} request
 * @param {Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);

  if (pathname === BASE && (request.method === 'GET' || request.method === 'HEAD')) {
    return Response.redirect(new URL(`${BASE}/`, request.url), 301);
  }

  if (pathname === `${BASE}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    /** @type {ReaiProject[]} */
    let projects = [];
    if (session && session.tenantId > 0) {
      try {
        const list = /** @type {ReaiProject[]} */ (
          await reaiAll(env, '/api/projects', {
            token: session.accessToken,
            tenantId: session.tenantId,
            query: { hierarchy: 'parents' },
          })
        );
        projects = list.filter((p) => !p.archived);
      } catch (err) {
        console.warn('SkatteFUNN initial project load failed:', err instanceof Error ? err.message : 'unknown');
        projects = [];
      }
    }
    return renderPage(session, projects);
  }

  if (pathname === `${BASE}/reai-projects` && request.method === 'GET') {
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) {
      return jsonResponse({ connected: false, projects: [] });
    }
    const tenant = session.tenants.find((t) => t.id === session.tenantId);
    try {
      const list = /** @type {ReaiProject[]} */ (
        await reaiAll(env, '/api/projects', {
          token: session.accessToken,
          tenantId: session.tenantId,
          query: { hierarchy: 'parents' },
        })
      );
      return jsonResponse({
        connected: true,
        companyName: tenant?.companyName ?? '',
        currencyCode: tenant?.currencyCode ?? 'NOK',
        projects: list
          .filter((p) => !p.archived)
          .map((p) => ({ id: p.id, name: p.name, number: p.number ?? null })),
      });
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : 'Could not load ReAI projects.', err instanceof HttpError ? err.status : 502);
    }
  }

  if (pathname === `${BASE}/reai-import` && request.method === 'POST') {
    const originError = requireSameOrigin(request);
    if (originError) return originError;
    const session = await readSession(env, request);
    if (!session || session.tenantId <= 0) {
      return errorResponse('Connect to ReAI and choose a company before importing.', 401);
    }
    const tenant = session.tenants.find((t) => t.id === session.tenantId);
    if (tenant && tenant.currencyCode !== 'NOK') {
      return errorResponse('SkatteFUNN reporting applies to Norwegian NOK companies only.', 400);
    }
    /** @type {{ year?: unknown, projectId?: unknown }} */
    let body;
    try {
      body = /** @type {{ year?: unknown, projectId?: unknown }} */ (await request.json());
    } catch {
      return errorResponse('Invalid JSON request payload.', 400);
    }
    const fiscalYear = Math.trunc(Number(body.year ?? new Date().getUTCFullYear()));
    if (!Number.isInteger(fiscalYear) || fiscalYear < 2015 || fiscalYear > 2099) {
      return errorResponse('Choose a valid fiscal year between 2015 and 2099.', 400);
    }
    const projectId = Math.max(0, Math.trunc(Number(body.projectId ?? 0)));
    try {
      const imported = await importFromReai(env, { token: session.accessToken, tenantId: session.tenantId }, fiscalYear, projectId);
      return jsonResponse(imported);
    } catch (err) {
      return errorResponse(
        err instanceof Error ? err.message : 'Could not import SkatteFUNN data from ReAI.',
        err instanceof HttpError ? err.status : 502,
      );
    }
  }

  return errorResponse('Unknown SkatteFUNN route.', 404);
}
