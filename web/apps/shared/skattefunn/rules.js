// @ts-check

/**
 * Statutory calculation engine for Norwegian SkatteFUNN documentation
 * (Skatteloven § 16-40 and FSFIN § 16-40).
 */

export const HOURLY_RATE_FACTOR = 0.0012;
export const MAX_HOURLY_RATE_NOK = 700;
export const MAX_HOURS_PER_EMPLOYEE_YEAR = 1850;
export const MAX_ANNUAL_COST_BASE_NOK = 25_000_000;
export const TAX_DEDUCTION_RATE = 0.19;
export const LARGE_COST_ITEM_THRESHOLD_NOK = 50_000;

/** @typedef {'Q1' | 'Q2' | 'Q3' | 'Q4'} QuarterKey */
/** @typedef {'employee' | 'related_party'} EmployeeKind */
/** @typedef {'approved_research' | 'external_rd' | 'materials_equipment'} CostCategory */

/** @type {readonly QuarterKey[]} */
export const QUARTER_KEYS = ['Q1', 'Q2', 'Q3', 'Q4'];

/** @type {Record<CostCategory, string>} */
export const COST_CATEGORY_LABELS = {
  approved_research: 'Purchased R&D (approved research institution)',
  external_rd: 'Purchased R&D (external supplier / consultant)',
  materials_equipment: 'Direct materials, consumables & equipment',
};

/**
 * @typedef {{
 *   id: string,
 *   code: string,
 *   title: string,
 * }} WorkPackage
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   email: string,
 *   kind: EmployeeKind,
 *   annualSalaryFte: number,
 *   ftePercent: number,
 *   quarterHours: Record<QuarterKey, number>,
 *   reaiEmployeeId?: number | null,
 * }} EmployeeRecord
 */

/**
 * @typedef {{
 *   id: string,
 *   date: string,
 *   employeeId: string,
 *   workPackage: string,
 *   description: string,
 *   hours: number,
 * }} DailyEntry
 */

/**
 * @typedef {{
 *   id: string,
 *   date: string,
 *   quarter: QuarterKey,
 *   category: CostCategory,
 *   supplier: string,
 *   voucherRef: string,
 *   accountNumber: string,
 *   workPackage: string,
 *   description: string,
 *   amountNok: number,
 * }} DirectCost
 */

/**
 * @typedef {{
 *   signed: boolean,
 *   signerName: string,
 *   signedAt: string,
 *   contentHash: string,
 * }} SignatureMark
 */

/**
 * @typedef {{
 *   employee: SignatureMark,
 *   leader: SignatureMark,
 * }} QuarterSignoff
 */

/**
 * @typedef {{
 *   version: 1,
 *   mode: 'manual' | 'reai',
 *   fiscalYear: number,
 *   companyName: string,
 *   orgNumber: string,
 *   projectNumber: string,
 *   projectTitle: string,
 *   approvedStart: string,
 *   approvedEnd: string,
 *   projectLeaderName: string,
 *   projectLeaderEmail: string,
 *   reaiProjectRef: string,
 *   otherPublicSupportNok: number,
 *   otherPublicSupportSource: string,
 *   auditorNotes: string,
 *   excludedPayrollNote: string,
 *   workPackages: WorkPackage[],
 *   employees: EmployeeRecord[],
 *   dailyEntries: DailyEntry[],
 *   directCosts: DirectCost[],
 *   signatures: Record<string, QuarterSignoff>,
 * }} ProjectState
 */

/**
 * @typedef {{
 *   employee: EmployeeRecord,
 *   rawHourlyRate: number,
 *   cappedHourlyRate: number,
 *   rateCapped: boolean,
 *   quarterHours: Record<QuarterKey, number>,
 *   quarterSource: Record<QuarterKey, 'daily' | 'manual'>,
 *   quarterCostNok: Record<QuarterKey, number>,
 *   totalLoggedHours: number,
 *   eligibleHours: number,
 *   hoursCapped: boolean,
 *   cappedExcessHours: number,
 *   personnelCostNok: number,
 * }} EmployeeCalc
 */

/**
 * @typedef {'no_hours' | 'unsigned' | 'partial' | 'signed' | 'stale'} QuarterSignStatus
 */

/**
 * @typedef {{
 *   key: string,
 *   employeeId: string,
 *   employeeName: string,
 *   employeeKind: EmployeeKind,
 *   quarter: QuarterKey,
 *   hours: number,
 *   source: 'daily' | 'manual',
 *   dailyCount: number,
 *   cappedHourlyRate: number,
 *   costNok: number,
 *   currentHash: string,
 *   signoff: QuarterSignoff,
 *   employeeValid: boolean,
 *   leaderValid: boolean,
 *   employeeStale: boolean,
 *   leaderStale: boolean,
 *   status: QuarterSignStatus,
 * }} QuarterSignRow
 */

/**
 * @typedef {{
 *   employees: EmployeeCalc[],
 *   quarterSignRows: QuarterSignRow[],
 *   activeQuarterRows: number,
 *   fullySignedQuarterRows: number,
 *   partialQuarterRows: number,
 *   unsignedQuarterRows: number,
 *   staleQuarterRows: number,
 *   totalLoggedHours: number,
 *   totalEligibleHours: number,
 *   totalPersonnelNok: number,
 *   totalApprovedResearchNok: number,
 *   totalExternalRdNok: number,
 *   totalMaterialsNok: number,
 *   totalDirectCostsNok: number,
 *   totalProjectCostsNok: number,
 *   costBaseCappedNok: number,
 *   annualCapExceeded: boolean,
 *   estimatedTaxCreditNok: number,
 *   otherPublicSupportNok: number,
 *   totalPublicAidNok: number,
 *   combinedAidPercent: number,
 *   largeCostItems: DirectCost[],
 *   warnings: string[],
 *   readinessChecks: Array<{ ok: boolean, tone: 'success' | 'warn' | 'danger', label: string, detail: string }>,
 * }} ReportSummary
 */

/** @param {number} n */
export function round2(n) {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/** @param {number} n */
export function formatNok(n) {
  const fixed = round2(n).toFixed(2);
  const [intPart = '0', decPart = '00'] = fixed.split('.');
  const negative = intPart.startsWith('-');
  const digits = negative ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negative ? '-' : ''}${grouped},${decPart}`;
}

/** @param {number} n */
export function formatHours(n) {
  return round2(n).toFixed(2).replace('.', ',');
}

/** @param {string} dateStr @returns {QuarterKey | null} */
export function quarterOfDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month >= 1 && month <= 3) return 'Q1';
  if (month >= 4 && month <= 6) return 'Q2';
  if (month >= 7 && month <= 9) return 'Q3';
  if (month >= 10 && month <= 12) return 'Q4';
  return null;
}

/** @param {number} year @param {QuarterKey} quarter */
export function quarterPeriodLabel(year, quarter) {
  switch (quarter) {
    case 'Q1': return `Q1 ${year} (Jan-Mar)`;
    case 'Q2': return `Q2 ${year} (Apr-Jun)`;
    case 'Q3': return `Q3 ${year} (Jul-Sep)`;
    case 'Q4': return `Q4 ${year} (Oct-Dec)`;
  }
}

/** @param {number} year @param {QuarterKey} quarter */
export function quarterEndDate(year, quarter) {
  switch (quarter) {
    case 'Q1': return `${year}-03-31`;
    case 'Q2': return `${year}-06-30`;
    case 'Q3': return `${year}-09-30`;
    case 'Q4': return `${year}-12-31`;
  }
}

/** @param {string} employeeId @param {QuarterKey} quarter */
export function signoffKey(employeeId, quarter) {
  return `${employeeId}:${quarter}`;
}

/** @returns {SignatureMark} */
export function emptySignatureMark() {
  return { signed: false, signerName: '', signedAt: '', contentHash: '' };
}

/** @returns {QuarterSignoff} */
export function emptyQuarterSignoff() {
  return { employee: emptySignatureMark(), leader: emptySignatureMark() };
}

/** @param {number} [year] @returns {ProjectState} */
export function createEmptyState(year = new Date().getFullYear()) {
  const fiscalYear = Number.isInteger(year) && year >= 2015 && year <= 2099 ? year : 2026;
  return {
    version: 1,
    mode: 'manual',
    fiscalYear,
    companyName: '',
    orgNumber: '',
    projectNumber: '',
    projectTitle: '',
    approvedStart: `${fiscalYear}-01-01`,
    approvedEnd: `${fiscalYear}-12-31`,
    projectLeaderName: '',
    projectLeaderEmail: '',
    reaiProjectRef: '',
    otherPublicSupportNok: 0,
    otherPublicSupportSource: '',
    auditorNotes: '',
    excludedPayrollNote: '',
    workPackages: [
      { id: 'wp-1', code: 'AP1', title: 'Research & architecture' },
      { id: 'wp-2', code: 'AP2', title: 'Prototype development' },
      { id: 'wp-3', code: 'AP3', title: 'Testing & validation' },
    ],
    employees: [
      {
        id: 'emp-1',
        name: '',
        email: '',
        kind: 'employee',
        annualSalaryFte: 0,
        ftePercent: 100,
        quarterHours: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
        reaiEmployeeId: null,
      },
    ],
    dailyEntries: [],
    directCosts: [],
    signatures: {},
  };
}

/**
 * Returns daily entries matching a specific employee, fiscal year and quarter.
 * @param {DailyEntry[]} entries
 * @param {string} employeeId
 * @param {number} fiscalYear
 * @param {QuarterKey} quarter
 * @returns {DailyEntry[]}
 */
export function entriesForEmployeeQuarter(entries, employeeId, fiscalYear, quarter) {
  const yearPrefix = `${fiscalYear}-`;
  return entries
    .filter(
      (e) =>
        e.employeeId === employeeId &&
        e.date.startsWith(yearPrefix) &&
        quarterOfDate(e.date) === quarter &&
        Number(e.hours) > 0,
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.workPackage.localeCompare(b.workPackage) || a.id.localeCompare(b.id));
}

/**
 * Computes hourly rate, quarterly hours, statutory caps and personnel cost for one employee.
 * @param {EmployeeRecord} employee
 * @param {DailyEntry[]} dailyEntries
 * @param {number} fiscalYear
 * @returns {EmployeeCalc}
 */
export function computeEmployeeCalc(employee, dailyEntries, fiscalYear) {
  const salaryFte = Math.max(0, Number(employee.annualSalaryFte) || 0);
  const rawHourlyRate = round2(salaryFte * HOURLY_RATE_FACTOR);
  const cappedHourlyRate = Math.min(MAX_HOURLY_RATE_NOK, rawHourlyRate);
  const rateCapped = rawHourlyRate > MAX_HOURLY_RATE_NOK;

  /** @type {Record<QuarterKey, number>} */
  const quarterHours = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  /** @type {Record<QuarterKey, 'daily' | 'manual'>} */
  const quarterSource = { Q1: 'manual', Q2: 'manual', Q3: 'manual', Q4: 'manual' };
  /** @type {Record<QuarterKey, number>} */
  const quarterCostNok = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };

  for (const q of QUARTER_KEYS) {
    const qEntries = entriesForEmployeeQuarter(dailyEntries, employee.id, fiscalYear, q);
    if (qEntries.length > 0) {
      quarterHours[q] = round2(qEntries.reduce((sum, item) => sum + Math.max(0, Number(item.hours) || 0), 0));
      quarterSource[q] = 'daily';
    } else {
      quarterHours[q] = round2(Math.max(0, Number(employee.quarterHours[q]) || 0));
      quarterSource[q] = 'manual';
    }
    quarterCostNok[q] = round2(quarterHours[q] * cappedHourlyRate);
  }

  const totalLoggedHours = round2(quarterHours.Q1 + quarterHours.Q2 + quarterHours.Q3 + quarterHours.Q4);
  const eligibleHours = Math.min(MAX_HOURS_PER_EMPLOYEE_YEAR, totalLoggedHours);
  const hoursCapped = totalLoggedHours > MAX_HOURS_PER_EMPLOYEE_YEAR;
  const cappedExcessHours = round2(Math.max(0, totalLoggedHours - MAX_HOURS_PER_EMPLOYEE_YEAR));
  const personnelCostNok = round2(eligibleHours * cappedHourlyRate);

  return {
    employee,
    rawHourlyRate,
    cappedHourlyRate,
    rateCapped,
    quarterHours,
    quarterSource,
    quarterCostNok,
    totalLoggedHours,
    eligibleHours,
    hoursCapped,
    cappedExcessHours,
    personnelCostNok,
  };
}

/**
 * Deterministic canonical string for an employee-quarter sign-off payload.
 * Changing hours, salary, or daily entries changes this digest so stale signatures are flagged.
 * @param {ProjectState} state
 * @param {string} employeeId
 * @param {QuarterKey} quarter
 * @returns {string}
 */
export function canonicalQuarterPayload(state, employeeId, quarter) {
  const emp = state.employees.find((e) => e.id === employeeId);
  if (!emp) return '';
  const calc = computeEmployeeCalc(emp, state.dailyEntries, state.fiscalYear);
  const qEntries = entriesForEmployeeQuarter(state.dailyEntries, employeeId, state.fiscalYear, quarter);
  return JSON.stringify({
    v: 1,
    fiscalYear: state.fiscalYear,
    projectNumber: state.projectNumber.trim(),
    orgNumber: state.orgNumber.replace(/\s+/g, ''),
    employeeId: emp.id,
    employeeName: emp.name.trim(),
    kind: emp.kind,
    annualSalaryFte: round2(emp.annualSalaryFte),
    cappedHourlyRate: calc.cappedHourlyRate,
    quarter,
    hours: calc.quarterHours[quarter],
    source: calc.quarterSource[quarter],
    entries: qEntries.map((e) => [e.date, e.workPackage.trim(), e.description.trim(), round2(e.hours)]),
  });
}

/**
 * Computes a SHA-256 hex digest using Web Crypto (works in modern browsers and Node 26).
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Computes SHA-256 hashes for every employee-quarter in the state.
 * @param {ProjectState} state
 * @returns {Promise<Record<string, string>>}
 */
export async function computeAllQuarterHashes(state) {
  /** @type {Record<string, string>} */
  const map = {};
  /** @type {Array<Promise<void>>} */
  const tasks = [];
  for (const emp of state.employees) {
    for (const q of QUARTER_KEYS) {
      const key = signoffKey(emp.id, q);
      const payload = canonicalQuarterPayload(state, emp.id, q);
      tasks.push(
        sha256Hex(payload).then((hash) => {
          map[key] = hash;
        }),
      );
    }
  }
  await Promise.all(tasks);
  return map;
}

/**
 * Computes full SkatteFUNN project summary, statutory cap adjustments,
 * quarterly sign-off status and auditor readiness checks.
 * @param {ProjectState} state
 * @param {Record<string, string>} [quarterHashes]
 * @returns {ReportSummary}
 */
export function computeReportSummary(state, quarterHashes = {}) {
  const employees = state.employees.map((emp) => computeEmployeeCalc(emp, state.dailyEntries, state.fiscalYear));

  const totalLoggedHours = round2(employees.reduce((s, e) => s + e.totalLoggedHours, 0));
  const totalEligibleHours = round2(employees.reduce((s, e) => s + e.eligibleHours, 0));
  const totalPersonnelNok = round2(employees.reduce((s, e) => s + e.personnelCostNok, 0));

  let totalApprovedResearchNok = 0;
  let totalExternalRdNok = 0;
  let totalMaterialsNok = 0;
  /** @type {DirectCost[]} */
  const largeCostItems = [];

  for (const item of state.directCosts) {
    const amount = round2(Number(item.amountNok) || 0);
    if (item.category === 'approved_research') totalApprovedResearchNok = round2(totalApprovedResearchNok + amount);
    else if (item.category === 'external_rd') totalExternalRdNok = round2(totalExternalRdNok + amount);
    else totalMaterialsNok = round2(totalMaterialsNok + amount);
    if (Math.abs(amount) > LARGE_COST_ITEM_THRESHOLD_NOK) {
      largeCostItems.push(item);
    }
  }

  const totalDirectCostsNok = round2(totalApprovedResearchNok + totalExternalRdNok + totalMaterialsNok);
  const totalProjectCostsNok = round2(totalPersonnelNok + totalDirectCostsNok);
  const costBaseCappedNok = Math.min(MAX_ANNUAL_COST_BASE_NOK, Math.max(0, totalProjectCostsNok));
  const annualCapExceeded = totalProjectCostsNok > MAX_ANNUAL_COST_BASE_NOK;
  const estimatedTaxCreditNok = round2(costBaseCappedNok * TAX_DEDUCTION_RATE);
  const otherPublicSupportNok = round2(Math.max(0, Number(state.otherPublicSupportNok) || 0));
  const totalPublicAidNok = round2(estimatedTaxCreditNok + otherPublicSupportNok);
  const combinedAidPercent = totalProjectCostsNok > 0 ? round2((totalPublicAidNok / totalProjectCostsNok) * 100) : 0;

  /** @type {QuarterSignRow[]} */
  const quarterSignRows = [];
  let activeQuarterRows = 0;
  let fullySignedQuarterRows = 0;
  let partialQuarterRows = 0;
  let unsignedQuarterRows = 0;
  let staleQuarterRows = 0;

  for (const q of QUARTER_KEYS) {
    for (const calc of employees) {
      const emp = calc.employee;
      const hours = calc.quarterHours[q];
      const key = signoffKey(emp.id, q);
      const signoff = state.signatures[key] ?? emptyQuarterSignoff();
      const currentHash = quarterHashes[key] ?? '';
      const qEntries = entriesForEmployeeQuarter(state.dailyEntries, emp.id, state.fiscalYear, q);

      const employeeStale = Boolean(
        signoff.employee.signed && currentHash && signoff.employee.contentHash && signoff.employee.contentHash !== currentHash,
      );
      const leaderStale = Boolean(
        signoff.leader.signed && currentHash && signoff.leader.contentHash && signoff.leader.contentHash !== currentHash,
      );
      const employeeValid = Boolean(signoff.employee.signed && !employeeStale);
      const leaderValid = Boolean(signoff.leader.signed && !leaderStale);

      /** @type {QuarterSignStatus} */
      let status = 'no_hours';
      if (hours > 0) {
        activeQuarterRows++;
        if (employeeStale || leaderStale) {
          status = 'stale';
          staleQuarterRows++;
        } else if (employeeValid && leaderValid) {
          status = 'signed';
          fullySignedQuarterRows++;
        } else if (employeeValid || leaderValid) {
          status = 'partial';
          partialQuarterRows++;
        } else {
          status = 'unsigned';
          unsignedQuarterRows++;
        }
      }

      quarterSignRows.push({
        key,
        employeeId: emp.id,
        employeeName: emp.name.trim() || 'Unnamed employee',
        employeeKind: emp.kind,
        quarter: q,
        hours,
        source: calc.quarterSource[q],
        dailyCount: qEntries.length,
        cappedHourlyRate: calc.cappedHourlyRate,
        costNok: calc.quarterCostNok[q],
        currentHash,
        signoff,
        employeeValid,
        leaderValid,
        employeeStale,
        leaderStale,
        status,
      });
    }
  }

  /** @type {string[]} */
  const warnings = [];
  const orgClean = state.orgNumber.replace(/\s+/g, '');
  if (!state.companyName.trim()) warnings.push('Enter the legal company name.');
  if (!/^\d{9}$/.test(orgClean)) warnings.push('Enter a valid 9-digit Norwegian organization number.');
  if (!state.projectNumber.trim()) warnings.push('Enter the Research Council (Forskningsradet) project number.');
  if (!state.projectLeaderName.trim()) warnings.push('Enter the project leader name required for quarterly timesheet approval.');

  for (const calc of employees) {
    const label = calc.employee.name.trim() || 'Unnamed employee';
    if (calc.totalLoggedHours > 0 && calc.cappedHourlyRate === 0) {
      warnings.push(`${label} has logged hours (${formatHours(calc.totalLoggedHours)} h) but NOK 0 annual salary.`);
    }
    if (calc.hoursCapped) {
      warnings.push(`${label} exceeds 1,850 hours (${formatHours(calc.totalLoggedHours)} h); ${formatHours(calc.cappedExcessHours)} h excluded by statutory cap.`);
    }
  }
  if (annualCapExceeded) {
    warnings.push(`Total project costs (NOK ${formatNok(totalProjectCostsNok)}) exceed the NOK 25,000,000 annual SkatteFUNN cap per company.`);
  }
  if (activeQuarterRows > 0 && fullySignedQuarterRows < activeQuarterRows) {
    const missing = activeQuarterRows - fullySignedQuarterRows;
    warnings.push(`${missing} of ${activeQuarterRows} active employee-quarter(s) lack dual electronic sign-off (employee + project leader).`);
  }
  if (staleQuarterRows > 0) {
    warnings.push(`${staleQuarterRows} quarter sign-off(s) were modified after signing and must be re-signed.`);
  }

  const manualOnlyQuarters = quarterSignRows.filter((r) => r.hours > 0 && r.source === 'manual').length;
  if (manualOnlyQuarters > 0) {
    warnings.push(`${manualOnlyQuarters} active employee-quarter(s) use manual quarterly totals without day-by-day rows in this tool; attach daily backing timesheets for the auditor.`);
  }

  const hasIds = Boolean(state.companyName.trim() && /^\d{9}$/.test(orgClean) && state.projectNumber.trim() && state.projectLeaderName.trim());
  const allSigned = activeQuarterRows > 0 && fullySignedQuarterRows === activeQuarterRows && staleQuarterRows === 0;
  const hasCosts = totalProjectCostsNok > 0;
  const anyRateCapped = employees.some((e) => e.rateCapped);
  const anyHoursCapped = employees.some((e) => e.hoursCapped);

  /** @type {ReportSummary['readinessChecks']} */
  const readinessChecks = [
    {
      ok: hasIds,
      tone: hasIds ? 'success' : 'warn',
      label: 'Company & project identification',
      detail: hasIds
        ? `${state.companyName.trim()} (${orgClean}) · Project ${state.projectNumber.trim()}`
        : 'Company name, 9-digit org. no., project number and project leader are required.',
    },
    {
      ok: hasCosts,
      tone: hasCosts ? 'success' : 'warn',
      label: 'Statutory rate & hour caps',
      detail: hasCosts
        ? `1.2 per mille (max NOK 700/h${anyRateCapped ? ', cap applied' : ''}) · max 1,850 h/yr${anyHoursCapped ? ' (cap applied)' : ''}`
        : 'Add employee salaries/hours or direct project costs to calculate the deduction base.',
    },
    {
      ok: allSigned,
      tone: allSigned ? 'success' : staleQuarterRows > 0 ? 'danger' : 'warn',
      label: 'Quarterly dual sign-off (FSFIN § 16-40)',
      detail: activeQuarterRows === 0
        ? 'No employee hours logged yet.'
        : `${fullySignedQuarterRows} of ${activeQuarterRows} active employee-quarters signed by both employee and project leader${staleQuarterRows ? ` (${staleQuarterRows} modified after signing)` : ''}.`,
    },
    {
      ok: true,
      tone: largeCostItems.length > 0 ? 'warn' : 'success',
      label: 'Items above NOK 50,000',
      detail: largeCostItems.length > 0
        ? `${largeCostItems.length} cost item(s) exceed NOK 50,000 and are specifically highlighted for the auditor.`
        : 'No single direct cost item exceeds NOK 50,000.',
    },
  ];

  return {
    employees,
    quarterSignRows,
    activeQuarterRows,
    fullySignedQuarterRows,
    partialQuarterRows,
    unsignedQuarterRows,
    staleQuarterRows,
    totalLoggedHours,
    totalEligibleHours,
    totalPersonnelNok,
    totalApprovedResearchNok,
    totalExternalRdNok,
    totalMaterialsNok,
    totalDirectCostsNok,
    totalProjectCostsNok,
    costBaseCappedNok,
    annualCapExceeded,
    estimatedTaxCreditNok,
    otherPublicSupportNok,
    totalPublicAidNok,
    combinedAidPercent,
    largeCostItems,
    warnings,
    readinessChecks,
  };
}

/**
 * Generates a realistic synthetic Norwegian SkatteFUNN project for testing and demonstration.
 * @param {number} [year]
 * @returns {Promise<ProjectState>}
 */
export async function buildSampleState(year = 2026) {
  /** @type {ProjectState} */
  const state = {
    version: 1,
    mode: 'manual',
    fiscalYear: year,
    companyName: 'Nordic Sensor AS',
    orgNumber: '923456789',
    projectNumber: '354210',
    projectTitle: 'Autonomous Grid Load Forecasting Engine',
    approvedStart: `${year}-01-01`,
    approvedEnd: `${year}-12-31`,
    projectLeaderName: 'Ingrid Solberg',
    projectLeaderEmail: 'ingrid@nordicsensor.example',
    reaiProjectRef: 'PRJ-354210 (SkatteFUNN)',
    otherPublicSupportNok: 0,
    otherPublicSupportSource: '',
    auditorNotes: 'Separate project dimension PRJ-354210 maintained continuously in general ledger. General overhead is excluded because the statutory 1.2 per mille rate covers indirect costs.',
    excludedPayrollNote: '',
    workPackages: [
      { id: 'wp-1', code: 'AP1', title: 'Telemetry ingestion & noise filtering' },
      { id: 'wp-2', code: 'AP2', title: 'Probabilistic forecasting model' },
      { id: 'wp-3', code: 'AP3', title: 'Field pilot & accuracy validation' },
    ],
    employees: [
      {
        id: 'emp-1',
        name: 'Ingrid Solberg',
        email: 'ingrid@nordicsensor.example',
        kind: 'employee',
        annualSalaryFte: 920_000,
        ftePercent: 100,
        quarterHours: { Q1: 0, Q2: 0, Q3: 185, Q4: 160 },
        reaiEmployeeId: null,
      },
      {
        id: 'emp-2',
        name: 'Henrik Aas',
        email: 'henrik@nordicsensor.example',
        kind: 'employee',
        annualSalaryFte: 760_000,
        ftePercent: 100,
        quarterHours: { Q1: 0, Q2: 0, Q3: 320, Q4: 290 },
        reaiEmployeeId: null,
      },
      {
        id: 'emp-3',
        name: 'Maja Østergård',
        email: 'maja@nordicsensor.example',
        kind: 'employee',
        annualSalaryFte: 520_000,
        ftePercent: 80,
        quarterHours: { Q1: 110, Q2: 125, Q3: 95, Q4: 80 },
        reaiEmployeeId: null,
      },
    ],
    dailyEntries: [
      { id: 'de-1', date: `${year}-01-14`, employeeId: 'emp-1', workPackage: 'AP1', description: 'Designed edge sensor anomaly filter specification', hours: 7.5 },
      { id: 'de-2', date: `${year}-02-11`, employeeId: 'emp-1', workPackage: 'AP1', description: 'Evaluated Kalman vs wavelet denoising on noisy meter feeds', hours: 72.5 },
      { id: 'de-3', date: `${year}-03-19`, employeeId: 'emp-1', workPackage: 'AP2', description: 'Baseline probabilistic demand model architecture', hours: 90.0 },
      { id: 'de-4', date: `${year}-04-16`, employeeId: 'emp-1', workPackage: 'AP2', description: 'Cross-validation pipeline for winter peak outliers', hours: 95.0 },
      { id: 'de-5', date: `${year}-06-12`, employeeId: 'emp-1', workPackage: 'AP2', description: 'Uncertainty calibration against substation measurements', hours: 85.0 },
      { id: 'de-6', date: `${year}-01-22`, employeeId: 'emp-2', workPackage: 'AP1', description: 'Implemented low-latency MQTT ingestion prototype', hours: 140.0 },
      { id: 'de-7', date: `${year}-03-24`, employeeId: 'emp-2', workPackage: 'AP2', description: 'Built GPU training harness and quantile loss module', hours: 170.0 },
      { id: 'de-8', date: `${year}-05-14`, employeeId: 'emp-2', workPackage: 'AP2', description: 'Optimised inference latency for embedded ARM gateway', hours: 165.0 },
      { id: 'de-9', date: `${year}-06-22`, employeeId: 'emp-2', workPackage: 'AP3', description: 'Prepared pilot deployment harness for Bergen grid testbed', hours: 145.0 },
    ],
    directCosts: [
      {
        id: 'dc-1',
        date: `${year}-05-20`,
        quarter: 'Q2',
        category: 'approved_research',
        supplier: 'SINTEF Energi AS',
        voucherRef: 'LF-2026-0142',
        accountNumber: '6700',
        workPackage: 'AP2',
        description: 'Statistical validation study of multi-horizon load forecasts',
        amountNok: 145_000,
      },
      {
        id: 'dc-2',
        date: `${year}-08-18`,
        quarter: 'Q3',
        category: 'external_rd',
        supplier: 'Fjord Embedded Lab AS',
        voucherRef: 'LF-2026-0289',
        accountNumber: '6705',
        workPackage: 'AP3',
        description: 'PCB prototype revision and thermal chamber verification',
        amountNok: 68_500,
      },
      {
        id: 'dc-3',
        date: `${year}-09-09`,
        quarter: 'Q3',
        category: 'materials_equipment',
        supplier: 'Elfa Distrelec AS',
        voucherRef: 'LF-2026-0311',
        accountNumber: '4000',
        workPackage: 'AP3',
        description: 'Industrial current transducers and test enclosure components (excl. VAT)',
        amountNok: 24_800,
      },
    ],
    signatures: {},
  };

  // Pre-sign Q1 and Q2 cleanly with verified SHA-256 hashes so users can see signed quarters and sign Q3/Q4 live.
  const hashes = await computeAllQuarterHashes(state);
  const preSignDates = {
    Q1: { emp: `${year}-04-02T09:15:00Z`, leader: `${year}-04-03T13:40:00Z` },
    Q2: { emp: `${year}-07-01T10:05:00Z`, leader: `${year}-07-02T14:20:00Z` },
  };
  for (const q of /** @type {const} */ (['Q1', 'Q2'])) {
    for (const emp of state.employees) {
      const key = signoffKey(emp.id, q);
      const hash = hashes[key] ?? '';
      state.signatures[key] = {
        employee: { signed: true, signerName: emp.name, signedAt: preSignDates[q].emp, contentHash: hash },
        leader: { signed: true, signerName: state.projectLeaderName, signedAt: preSignDates[q].leader, contentHash: hash },
      };
    }
  }
  return state;
}

/**
 * Validates and normalizes parsed JSON state (e.g. from localStorage or uploaded backup).
 * @param {unknown} raw
 * @returns {ProjectState}
 */
export function normalizeState(raw) {
  const fallback = createEmptyState();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = /** @type {Record<string, unknown>} */ (raw);
  const str = (/** @type {unknown} */ v, d = '') => (typeof v === 'string' ? v : d);
  const num = (/** @type {unknown} */ v, d = 0) => {
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : d;
  };
  const year = Math.trunc(num(obj.fiscalYear, fallback.fiscalYear));
  const fiscalYear = year >= 2015 && year <= 2099 ? year : fallback.fiscalYear;

  const workPackages = Array.isArray(obj.workPackages)
    ? obj.workPackages
        .filter((w) => w && typeof w === 'object')
        .map((w, idx) => {
          const item = /** @type {Record<string, unknown>} */ (w);
          return {
            id: str(item.id, `wp-${idx + 1}`),
            code: str(item.code, `AP${idx + 1}`).slice(0, 20),
            title: str(item.title, '').slice(0, 140),
          };
        })
    : fallback.workPackages;

  const employees = Array.isArray(obj.employees)
    ? obj.employees
        .filter((e) => e && typeof e === 'object')
        .map((e, idx) => {
          const item = /** @type {Record<string, unknown>} */ (e);
          const qh = item.quarterHours && typeof item.quarterHours === 'object'
            ? /** @type {Record<string, unknown>} */ (item.quarterHours)
            : {};
          return {
            id: str(item.id, `emp-${idx + 1}`),
            name: str(item.name, '').slice(0, 120),
            email: str(item.email, '').slice(0, 140),
            kind: /** @type {EmployeeKind} */ (item.kind === 'related_party' ? 'related_party' : 'employee'),
            annualSalaryFte: Math.max(0, round2(num(item.annualSalaryFte, 0))),
            ftePercent: Math.min(100, Math.max(1, round2(num(item.ftePercent, 100)))),
            quarterHours: {
              Q1: Math.max(0, round2(num(qh.Q1, 0))),
              Q2: Math.max(0, round2(num(qh.Q2, 0))),
              Q3: Math.max(0, round2(num(qh.Q3, 0))),
              Q4: Math.max(0, round2(num(qh.Q4, 0))),
            },
            reaiEmployeeId: typeof item.reaiEmployeeId === 'number' ? item.reaiEmployeeId : null,
          };
        })
    : fallback.employees;

  const dailyEntries = Array.isArray(obj.dailyEntries)
    ? obj.dailyEntries
        .filter((d) => d && typeof d === 'object')
        .map((d, idx) => {
          const item = /** @type {Record<string, unknown>} */ (d);
          return {
            id: str(item.id, `de-${idx + 1}`),
            date: str(item.date, `${fiscalYear}-01-01`).slice(0, 10),
            employeeId: str(item.employeeId, ''),
            workPackage: str(item.workPackage, 'AP1').slice(0, 40),
            description: str(item.description, '').slice(0, 300),
            hours: Math.max(0, round2(num(item.hours, 0))),
          };
        })
    : [];

  const directCosts = Array.isArray(obj.directCosts)
    ? obj.directCosts
        .filter((c) => c && typeof c === 'object')
        .map((c, idx) => {
          const item = /** @type {Record<string, unknown>} */ (c);
          const date = str(item.date, `${fiscalYear}-01-01`).slice(0, 10);
          const qRaw = str(item.quarter, '');
          /** @type {QuarterKey} */
          const quarter = qRaw === 'Q1' || qRaw === 'Q2' || qRaw === 'Q3' || qRaw === 'Q4'
            ? qRaw
            : (quarterOfDate(date) ?? 'Q1');
          const catRaw = str(item.category, 'external_rd');
          /** @type {CostCategory} */
          const category = catRaw === 'approved_research' || catRaw === 'external_rd' || catRaw === 'materials_equipment'
            ? catRaw
            : 'external_rd';
          return {
            id: str(item.id, `dc-${idx + 1}`),
            date,
            quarter,
            category,
            supplier: str(item.supplier, '').slice(0, 140),
            voucherRef: str(item.voucherRef, '').slice(0, 60),
            accountNumber: str(item.accountNumber, '').slice(0, 20),
            workPackage: str(item.workPackage, '').slice(0, 40),
            description: str(item.description, '').slice(0, 300),
            amountNok: round2(num(item.amountNok, 0)),
          };
        })
    : [];

  /** @type {Record<string, QuarterSignoff>} */
  const signatures = {};
  if (obj.signatures && typeof obj.signatures === 'object') {
    for (const [key, val] of Object.entries(/** @type {Record<string, unknown>} */ (obj.signatures))) {
      if (!val || typeof val !== 'object') continue;
      const entry = /** @type {Record<string, unknown>} */ (val);
      const parseMark = (/** @type {unknown} */ m) => {
        if (!m || typeof m !== 'object') return emptySignatureMark();
        const mk = /** @type {Record<string, unknown>} */ (m);
        return {
          signed: Boolean(mk.signed),
          signerName: str(mk.signerName, '').slice(0, 120),
          signedAt: str(mk.signedAt, '').slice(0, 40),
          contentHash: str(mk.contentHash, '').slice(0, 64),
        };
      };
      signatures[key] = {
        employee: parseMark(entry.employee),
        leader: parseMark(entry.leader),
      };
    }
  }

  return {
    version: 1,
    mode: obj.mode === 'reai' ? 'reai' : 'manual',
    fiscalYear,
    companyName: str(obj.companyName, '').slice(0, 140),
    orgNumber: str(obj.orgNumber, '').slice(0, 20),
    projectNumber: str(obj.projectNumber, '').slice(0, 40),
    projectTitle: str(obj.projectTitle, '').slice(0, 180),
    approvedStart: str(obj.approvedStart, `${fiscalYear}-01-01`).slice(0, 10),
    approvedEnd: str(obj.approvedEnd, `${fiscalYear}-12-31`).slice(0, 10),
    projectLeaderName: str(obj.projectLeaderName, '').slice(0, 120),
    projectLeaderEmail: str(obj.projectLeaderEmail, '').slice(0, 140),
    reaiProjectRef: str(obj.reaiProjectRef, '').slice(0, 120),
    otherPublicSupportNok: Math.max(0, round2(num(obj.otherPublicSupportNok, 0))),
    otherPublicSupportSource: str(obj.otherPublicSupportSource, '').slice(0, 160),
    auditorNotes: str(obj.auditorNotes, '').slice(0, 1500),
    excludedPayrollNote: str(obj.excludedPayrollNote, '').slice(0, 400),
    workPackages,
    employees,
    dailyEntries,
    directCosts,
    signatures,
  };
}

/**
 * Exports a semicolon-separated UTF-8 BOM CSV workpaper for auditors (Excel-compatible in Norway).
 * @param {ProjectState} state
 * @param {ReportSummary} summary
 * @returns {string}
 */
export function buildAuditorCsv(state, summary) {
  /** @param {string} text */
  const q = (text) => '"' + String(text).replace(/[\r\n]+/g, ' ').replace(/^\s*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  /** @param {number} n */
  const dec = (n) => round2(n).toFixed(2).replace('.', ',');

  const rows = [
    ['SkatteFUNN Auditor Workpaper', q(state.companyName), q(state.orgNumber), String(state.fiscalYear), q(state.projectNumber)].join(';'),
    ['Project title', q(state.projectTitle), 'Project leader', q(state.projectLeaderName)].join(';'),
    '',
    'COST SUMMARY;NOK',
    ['Own personnel & related-party hours (capped 700 NOK/h, 1850 h/yr)', dec(summary.totalPersonnelNok)].join(';'),
    ['Purchased R&D - approved research institutions', dec(summary.totalApprovedResearchNok)].join(';'),
    ['Purchased R&D - external suppliers', dec(summary.totalExternalRdNok)].join(';'),
    ['Direct materials, consumables & equipment', dec(summary.totalMaterialsNok)].join(';'),
    ['Total eligible project costs', dec(summary.totalProjectCostsNok)].join(';'),
    ['Capped deduction basis (max 25,000,000 NOK)', dec(summary.costBaseCappedNok)].join(';'),
    ['Estimated SkatteFUNN tax credit (19%)', dec(summary.estimatedTaxCreditNok)].join(';'),
    ['Other public support', dec(summary.otherPublicSupportNok)].join(';'),
    '',
    'PERSONNEL;Kind;Annual salary 100% FTE;FTE %;Raw rate (1.2 per mille);Capped rate;Q1 h;Q2 h;Q3 h;Q4 h;Logged h;Eligible h;Eligible NOK',
    ...summary.employees.map((e) => [
      q(e.employee.name || 'Unnamed'),
      e.employee.kind,
      dec(e.employee.annualSalaryFte),
      dec(e.employee.ftePercent),
      dec(e.rawHourlyRate),
      dec(e.cappedHourlyRate),
      dec(e.quarterHours.Q1),
      dec(e.quarterHours.Q2),
      dec(e.quarterHours.Q3),
      dec(e.quarterHours.Q4),
      dec(e.totalLoggedHours),
      dec(e.eligibleHours),
      dec(e.personnelCostNok),
    ].join(';')),
    '',
    'QUARTERLY ELECTRONIC SIGN-OFFS;Employee;Hours;Source;Employee signed;Employee signer;Employee timestamp UTC;Leader signed;Leader signer;Leader timestamp UTC;Status;SHA-256 hash',
    ...summary.quarterSignRows
      .filter((r) => r.hours > 0)
      .map((r) => [
        r.quarter,
        q(r.employeeName),
        dec(r.hours),
        r.source,
        r.employeeValid ? 'YES' : r.employeeStale ? 'STALE' : 'NO',
        q(r.signoff.employee.signerName),
        q(r.signoff.employee.signedAt),
        r.leaderValid ? 'YES' : r.leaderStale ? 'STALE' : 'NO',
        q(r.signoff.leader.signerName),
        q(r.signoff.leader.signedAt),
        r.status,
        q(r.currentHash),
      ].join(';')),
    '',
    'DIRECT COSTS & PURCHASED R&D;Quarter;Category;Supplier;Voucher;Account;Work package;Description;NOK;Over 50k',
    ...state.directCosts.map((c) => [
      c.date,
      c.quarter,
      q(COST_CATEGORY_LABELS[c.category]),
      q(c.supplier),
      q(c.voucherRef),
      q(c.accountNumber),
      q(c.workPackage),
      q(c.description),
      dec(c.amountNok),
      Math.abs(c.amountNok) > LARGE_COST_ITEM_THRESHOLD_NOK ? 'YES' : 'NO',
    ].join(';')),
  ];

  if (state.dailyEntries.length > 0) {
    const empMap = new Map(state.employees.map((e) => [e.id, e.name || 'Unnamed']));
    rows.push('', 'DAILY TIMESHEET LOG;Quarter;Employee;Work package;Description;Hours');
    for (const d of [...state.dailyEntries].sort((a, b) => a.date.localeCompare(b.date))) {
      rows.push([
        d.date,
        quarterOfDate(d.date) ?? '',
        q(empMap.get(d.employeeId) ?? d.employeeId),
        q(d.workPackage),
        q(d.description),
        dec(d.hours),
      ].join(';'));
    }
  }

  return '\uFEFF' + rows.join('\r\n');
}
