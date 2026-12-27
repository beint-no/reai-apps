// @ts-check
import {
  COST_CATEGORY_LABELS,
  LARGE_COST_ITEM_THRESHOLD_NOK,
  MAX_HOURLY_RATE_NOK,
  QUARTER_KEYS,
  buildAuditorCsv,
  buildSampleState,
  computeAllQuarterHashes,
  computeReportSummary,
  createEmptyState,
  emptyQuarterSignoff,
  emptySignatureMark,
  formatHours,
  formatNok,
  normalizeState,
  quarterOfDate,
  quarterPeriodLabel,
  round2,
  sha256Hex,
  signoffKey,
} from './rules.js';
import { generateSkattefunnPdf } from './pdf.js';

/** @typedef {import('./rules.js').ProjectState} ProjectState */
/** @typedef {import('./rules.js').QuarterKey} QuarterKey */
/** @typedef {import('./rules.js').CostCategory} CostCategory */
/** @typedef {import('./rules.js').EmployeeKind} EmployeeKind */

const STORAGE_KEY = 'reai.skattefunn.v1';

/**
 * Safe DOM element builder (avoids innerHTML completely).
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | boolean | null | undefined>} [attrs]
 * @param {...(Node | string | null | undefined)} children
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** @param {string} id */
function byId(id) {
  return document.getElementById(id);
}

/** @param {string} id */
function inputEl(id) {
  return /** @type {HTMLInputElement | null} */ (document.getElementById(id));
}

/** @param {string} id */
function selectEl(id) {
  return /** @type {HTMLSelectElement | null} */ (document.getElementById(id));
}

/** @param {string} prefix */
function makeId(prefix) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}

function nowUtcStamp() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}

/** @param {string} filename @param {Blob} blob */
function triggerDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** @param {ProjectState} state */
function safeSlug(state) {
  const proj = state.projectNumber.trim().replace(/[^a-zA-Z0-9_-]+/g, '') || 'project';
  return `skattefunn-${state.fiscalYear}-${proj}`;
}

/**
 * Parses a semicolon- or comma-delimited daily timesheet CSV.
 * Expected columns: Date, Employee, WorkPackage, Description, Hours.
 * @param {string} text
 * @returns {Array<{ date: string, employee: string, workPackage: string, description: string, hours: number }>}
 */
function parseDailyCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rawLines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (rawLines.length === 0) return [];
  const first = rawLines[0] ?? '';
  const delim = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  /** @param {string} line */
  const splitLine = (line) => {
    /** @type {string[]} */
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const rows = rawLines.map(splitLine);
  const firstRow = rows[0] ?? [];
  const hasHeader = firstRow.some((c) => /date|dato|employee|ansatt|hour|timer/i.test(c));
  const dataRows = hasHeader ? rows.slice(1) : rows;
  /** @type {Array<{ date: string, employee: string, workPackage: string, description: string, hours: number }>} */
  const parsed = [];
  for (const r of dataRows) {
    const dateRaw = (r[0] ?? '').trim();
    const dm = /^(\d{4}-\d{2}-\d{2})$/.exec(dateRaw) ?? /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(dateRaw);
    const date = dm ? (dm.length === 2 ? dm[1] ?? '' : `${dm[3]}-${dm[2]}-${dm[1]}`) : '';
    const employee = (r[1] ?? '').trim();
    const workPackage = (r[2] ?? 'AP1').trim() || 'AP1';
    const description = (r[3] ?? '').trim();
    const hoursNum = Number(String(r[4] ?? '').replace(',', '.').replace(/\s+/g, ''));
    if (date && employee && Number.isFinite(hoursNum) && hoursNum > 0) {
      parsed.push({ date, employee, workPackage, description, hours: round2(hoursNum) });
    }
  }
  return parsed;
}

const root = byId('sf-app');
if (root) {
  const defaultYear = Number(root.getAttribute('data-default-year')) || new Date().getUTCFullYear();
  /** @type {ProjectState} */
  let state = loadInitialState(defaultYear);
  /** @type {Record<string, string>} */
  let quarterHashes = {};
  /** @type {'ALL' | QuarterKey} */
  let activeQuarterFilter = 'ALL';
  /** @type {number} */
  let renderTicket = 0;

  /** @param {number} year @returns {ProjectState} */
  function loadInitialState(year) {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return normalizeState(JSON.parse(saved));
    } catch {
      // Ignore unavailable storage or corrupt draft.
    }
    return createEmptyState(year);
  }

  function persistState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors.
    }
  }

  /** @param {string} msg @param {'info' | 'success' | 'danger'} [tone] */
  function showBanner(msg, tone = 'info') {
    const banner = byId('sf-banner');
    if (!banner) return;
    if (!msg) {
      banner.hidden = true;
      banner.textContent = '';
      return;
    }
    banner.hidden = false;
    banner.setAttribute('data-tone', tone);
    banner.textContent = msg;
  }

  /** @param {'manual' | 'reai'} mode */
  function setMode(mode) {
    state.mode = mode;
    const manualBtn = byId('sf-mode-manual');
    const reaiBtn = byId('sf-mode-reai');
    const reaiSec = byId('sf-reai-section');
    manualBtn?.setAttribute('aria-pressed', mode === 'manual' ? 'true' : 'false');
    reaiBtn?.setAttribute('aria-pressed', mode === 'reai' ? 'true' : 'false');
    if (reaiSec) reaiSec.hidden = mode !== 'reai';
    persistState();
  }

  function syncProjectInputsFromState() {
    /** @type {Array<[string, string]>} */
    const map = [
      ['sf-company-name', state.companyName],
      ['sf-org-number', state.orgNumber],
      ['sf-fiscal-year', String(state.fiscalYear)],
      ['sf-project-number', state.projectNumber],
      ['sf-project-title', state.projectTitle],
      ['sf-approved-start', state.approvedStart],
      ['sf-approved-end', state.approvedEnd],
      ['sf-reai-ref', state.reaiProjectRef],
      ['sf-leader-name', state.projectLeaderName],
      ['sf-leader-email', state.projectLeaderEmail],
      ['sf-other-support', String(state.otherPublicSupportNok)],
      ['sf-other-support-src', state.otherPublicSupportSource],
    ];
    for (const [id, val] of map) {
      const node = inputEl(id);
      if (node && document.activeElement !== node) node.value = val;
    }
    const notes = /** @type {HTMLTextAreaElement | null} */ (byId('sf-auditor-notes'));
    if (notes && document.activeElement !== notes) notes.value = state.auditorNotes;

    const excludedNote = byId('sf-excluded-payroll');
    if (excludedNote) {
      excludedNote.hidden = !state.excludedPayrollNote;
      excludedNote.textContent = state.excludedPayrollNote;
    }
  }

  function renderWorkPackages() {
    const list = byId('sf-wp-list');
    if (!list) return;
    const rows = state.workPackages.map((wp) => {
      const codeInput = el('input', {
        type: 'text',
        value: wp.code,
        placeholder: 'AP1',
        'aria-label': 'Work package code',
      });
      codeInput.addEventListener('input', () => {
        wp.code = codeInput.value;
        persistState();
      });
      const titleInput = el('input', {
        type: 'text',
        value: wp.title,
        placeholder: 'Work package / sub-goal description',
        'aria-label': 'Work package description',
      });
      titleInput.addEventListener('input', () => {
        wp.title = titleInput.value;
        persistState();
      });
      const rmBtn = el('button', { type: 'button', class: 'sf-icon-btn', 'aria-label': `Remove ${wp.code}` }, '×');
      rmBtn.addEventListener('click', () => {
        state.workPackages = state.workPackages.filter((item) => item.id !== wp.id);
        persistState();
        renderWorkPackages();
      });
      return el('div', { class: 'sf-wp-row' }, codeInput, titleInput, rmBtn);
    });
    list.replaceChildren(...rows);
  }

  function renderEmployeesTable() {
    const tbody = byId('sf-emp-tbody');
    if (!tbody) return;
    const summary = computeReportSummary(state, quarterHashes);

    const trs = summary.employees.map((calc) => {
      const emp = calc.employee;

      const nameInput = el('input', {
        type: 'text',
        value: emp.name,
        placeholder: 'Employee name',
        'aria-label': 'Employee name',
      });
      nameInput.addEventListener('input', () => {
        emp.name = nameInput.value;
        persistState();
        void refreshComputedViews();
        renderDailyEmployeeSelect();
      });

      const kindSelect = el(
        'select',
        { 'aria-label': 'Personnel type' },
        el('option', { value: 'employee', selected: emp.kind === 'employee' }, 'Own employee'),
        el('option', { value: 'related_party', selected: emp.kind === 'related_party' }, 'Related-party hired'),
      );
      kindSelect.addEventListener('change', () => {
        emp.kind = /** @type {EmployeeKind} */ (kindSelect.value === 'related_party' ? 'related_party' : 'employee');
        persistState();
        void refreshComputedViews();
      });

      const salInput = el('input', {
        type: 'number',
        class: 'sf-num-input sf-salary-input',
        min: '0',
        step: '1000',
        value: String(emp.annualSalaryFte),
        'aria-label': `100% FTE annual salary for ${emp.name || 'employee'}`,
      });
      salInput.addEventListener('input', () => {
        emp.annualSalaryFte = Math.max(0, round2(Number(salInput.value) || 0));
        persistState();
        void refreshComputedViews();
      });

      const fteInput = el('input', {
        type: 'number',
        class: 'sf-num-input sf-pct-input',
        min: '1',
        max: '100',
        step: '1',
        value: String(emp.ftePercent),
        'aria-label': `FTE percent for ${emp.name || 'employee'}`,
      });
      fteInput.addEventListener('input', () => {
        emp.ftePercent = Math.min(100, Math.max(1, round2(Number(fteInput.value) || 100)));
        persistState();
      });

      const rateCell = el('td', { class: 'num', 'data-emp-rate': emp.id });
      updateEmployeeRateCell(rateCell, calc);

      const qCells = QUARTER_KEYS.map((q) => {
        const isDaily = calc.quarterSource[q] === 'daily';
        if (isDaily) {
          return el(
            'td',
            { class: 'num', 'data-emp-q': `${emp.id}:${q}` },
            el('strong', {}, formatHours(calc.quarterHours[q])),
            el('span', { class: 'sf-cell-meta' }, 'From daily log'),
          );
        }
        const qInput = el('input', {
          type: 'number',
          class: 'sf-num-input',
          min: '0',
          max: '1850',
          step: '0.5',
          value: String(emp.quarterHours[q]),
          'aria-label': `${q} hours for ${emp.name || 'employee'}`,
        });
        qInput.addEventListener('input', () => {
          emp.quarterHours[q] = Math.max(0, round2(Number(qInput.value) || 0));
          persistState();
          void refreshComputedViews();
        });
        return el('td', { class: 'num', 'data-emp-q': `${emp.id}:${q}` }, qInput);
      });

      const hoursCell = el('td', { class: 'num', 'data-emp-hours': emp.id });
      updateEmployeeHoursCell(hoursCell, calc);

      const costCell = el('td', { class: 'num', 'data-emp-cost': emp.id });
      updateEmployeeCostCell(costCell, calc);

      const rmBtn = el('button', { type: 'button', class: 'sf-icon-btn', 'aria-label': `Remove ${emp.name || 'employee'}` }, '×');
      rmBtn.addEventListener('click', () => {
        state.employees = state.employees.filter((item) => item.id !== emp.id);
        state.dailyEntries = state.dailyEntries.filter((d) => d.employeeId !== emp.id);
        for (const q of QUARTER_KEYS) {
          delete state.signatures[signoffKey(emp.id, q)];
        }
        persistState();
        renderAllTables();
        void refreshComputedViews();
      });

      return el(
        'tr',
        {},
        el('td', {}, el('div', { class: 'sf-emp-name-cell' }, nameInput, kindSelect)),
        el('td', { class: 'num' }, salInput),
        el('td', { class: 'num' }, fteInput),
        rateCell,
        ...qCells,
        hoursCell,
        costCell,
        el('td', {}, rmBtn),
      );
    });

    if (trs.length === 0) {
      tbody.replaceChildren(
        el('tr', {}, el('td', { colspan: '11', class: 'muted-note' }, 'No employees yet. Click "+ Add employee" to begin.')),
      );
    } else {
      tbody.replaceChildren(...trs);
    }
  }

  /** @param {HTMLElement} cell @param {import('./rules.js').EmployeeCalc} calc */
  function updateEmployeeRateCell(cell, calc) {
    const children = [el('strong', {}, `${formatNok(calc.cappedHourlyRate)}`)];
    if (calc.rateCapped) {
      children.push(el('span', { class: 'sf-cell-meta' }, `Capped (raw ${formatNok(calc.rawHourlyRate)})`));
    }
    cell.replaceChildren(...children);
  }

  /** @param {HTMLElement} cell @param {import('./rules.js').EmployeeCalc} calc */
  function updateEmployeeHoursCell(cell, calc) {
    const children = [el('strong', {}, `${formatHours(calc.eligibleHours)} h`)];
    if (calc.hoursCapped) {
      children.push(el('span', { class: 'sf-tag sf-tag-warn' }, `Cap 1 850 (logged ${formatHours(calc.totalLoggedHours)})`));
    }
    cell.replaceChildren(...children);
  }

  /** @param {HTMLElement} cell @param {import('./rules.js').EmployeeCalc} calc */
  function updateEmployeeCostCell(cell, calc) {
    cell.replaceChildren(el('strong', {}, formatNok(calc.personnelCostNok)));
  }

  function renderDailyEmployeeSelect() {
    const sel = selectEl('sf-de-emp');
    if (!sel) return;
    const prev = sel.value;
    const options = state.employees.map((e) =>
      el('option', { value: e.id }, e.name.trim() || 'Unnamed employee'),
    );
    sel.replaceChildren(...options);
    if (prev && state.employees.some((e) => e.id === prev)) {
      sel.value = prev;
    }
  }

  function renderDailyTable() {
    const tbody = byId('sf-daily-tbody');
    const countEl = byId('sf-daily-count');
    if (countEl) countEl.textContent = String(state.dailyEntries.length);
    if (!tbody) return;

    const empMap = new Map(state.employees.map((e) => [e.id, e.name.trim() || 'Unnamed employee']));
    const sorted = [...state.dailyEntries].sort((a, b) => a.date.localeCompare(b.date));

    if (sorted.length === 0) {
      tbody.replaceChildren(
        el('tr', {}, el('td', { colspan: '7', class: 'muted-note' }, 'No daily timesheet entries recorded. Using manual Q1–Q4 hours per employee above.')),
      );
      return;
    }

    const trs = sorted.map((entry) => {
      const rmBtn = el('button', { type: 'button', class: 'sf-icon-btn', 'aria-label': 'Remove daily entry' }, '×');
      rmBtn.addEventListener('click', () => {
        state.dailyEntries = state.dailyEntries.filter((d) => d.id !== entry.id);
        persistState();
        renderEmployeesTable();
        renderDailyTable();
        void refreshComputedViews();
      });
      return el(
        'tr',
        {},
        el('td', { class: 'mono' }, entry.date),
        el('td', {}, quarterOfDate(entry.date) ?? '—'),
        el('td', {}, empMap.get(entry.employeeId) ?? 'Unknown'),
        el('td', { class: 'mono' }, entry.workPackage || '—'),
        el('td', {}, entry.description || '—'),
        el('td', { class: 'num' }, formatHours(entry.hours)),
        el('td', {}, rmBtn),
      );
    });
    tbody.replaceChildren(...trs);
  }

  function renderCostsTable() {
    const tbody = byId('sf-cost-tbody');
    if (!tbody) return;

    if (state.directCosts.length === 0) {
      tbody.replaceChildren(
        el('tr', {}, el('td', { colspan: '9', class: 'muted-note' }, 'No purchased R&D or direct costs added yet. Click "+ Add direct cost" to add invoices or materials.')),
      );
      return;
    }

    const trs = state.directCosts.map((cost) => {
      const dateInput = el('input', { type: 'date', value: cost.date, 'aria-label': 'Cost date' });
      dateInput.addEventListener('change', () => {
        cost.date = dateInput.value;
        cost.quarter = quarterOfDate(cost.date) ?? cost.quarter;
        persistState();
        void refreshComputedViews();
      });

      const catSelect = el(
        'select',
        { 'aria-label': 'Cost category' },
        ...Object.entries(COST_CATEGORY_LABELS).map(([k, label]) =>
          el('option', { value: k, selected: cost.category === k }, label),
        ),
      );
      catSelect.addEventListener('change', () => {
        const val = catSelect.value;
        if (val === 'approved_research' || val === 'external_rd' || val === 'materials_equipment') {
          cost.category = val;
        }
        persistState();
        void refreshComputedViews();
      });

      const supInput = el('input', { type: 'text', value: cost.supplier, placeholder: 'Supplier name', 'aria-label': 'Supplier' });
      supInput.addEventListener('input', () => {
        cost.supplier = supInput.value;
        persistState();
      });

      const refInput = el('input', { type: 'text', value: cost.voucherRef, placeholder: 'Voucher / inv.', 'aria-label': 'Voucher reference' });
      refInput.addEventListener('input', () => {
        cost.voucherRef = refInput.value;
        persistState();
      });

      const accInput = el('input', { type: 'text', value: cost.accountNumber, placeholder: '6700', 'aria-label': 'Account number' });
      accInput.addEventListener('input', () => {
        cost.accountNumber = accInput.value;
        persistState();
      });

      const wpInput = el('input', { type: 'text', value: cost.workPackage, placeholder: 'AP1', 'aria-label': 'Work package' });
      wpInput.addEventListener('input', () => {
        cost.workPackage = wpInput.value;
        persistState();
      });

      const descInput = el('input', { type: 'text', value: cost.description, placeholder: 'Project cost description', 'aria-label': 'Description' });
      descInput.addEventListener('input', () => {
        cost.description = descInput.value;
        persistState();
      });

      const amtInput = el('input', {
        type: 'number',
        class: 'sf-num-input',
        step: '0.01',
        value: String(cost.amountNok),
        'aria-label': 'Amount NOK excluding VAT',
      });
      const flagSpan = el('span', { class: 'sf-cell-meta', 'data-cost-flag': cost.id });
      const syncFlag = () => {
        if (Math.abs(cost.amountNok) > LARGE_COST_ITEM_THRESHOLD_NOK) {
          flagSpan.replaceChildren(el('span', { class: 'sf-tag sf-tag-warn' }, '> 50k auditor item'));
        } else {
          flagSpan.replaceChildren();
        }
      };
      syncFlag();
      amtInput.addEventListener('input', () => {
        cost.amountNok = round2(Number(amtInput.value) || 0);
        syncFlag();
        persistState();
        void refreshComputedViews();
      });

      const rmBtn = el('button', { type: 'button', class: 'sf-icon-btn', 'aria-label': 'Remove cost row' }, '×');
      rmBtn.addEventListener('click', () => {
        state.directCosts = state.directCosts.filter((c) => c.id !== cost.id);
        persistState();
        renderCostsTable();
        void refreshComputedViews();
      });

      return el(
        'tr',
        {},
        el('td', {}, dateInput),
        el('td', {}, catSelect),
        el('td', {}, supInput),
        el('td', {}, refInput),
        el('td', {}, accInput),
        el('td', {}, wpInput),
        el('td', {}, descInput),
        el('td', { class: 'num' }, amtInput, flagSpan),
        el('td', {}, rmBtn),
      );
    });
    tbody.replaceChildren(...trs);
  }

  /** @param {import('./rules.js').ReportSummary} summary */
  function renderSigningPanels(summary) {
    const container = byId('sf-sign-panels');
    if (!container) return;

    const quartersToShow = activeQuarterFilter === 'ALL' ? QUARTER_KEYS : [activeQuarterFilter];
    /** @type {HTMLElement[]} */
    const groups = [];

    for (const q of quartersToShow) {
      const rows = summary.quarterSignRows.filter((r) => r.quarter === q && r.hours > 0);
      const signedCount = rows.filter((r) => r.status === 'signed').length;

      const statusBadge = rows.length === 0
        ? el('span', { class: 'sf-tag' }, 'No hours logged')
        : signedCount === rows.length
          ? el('span', { class: 'sf-tag sf-tag-ok' }, `All ${rows.length} signed`)
          : el('span', { class: 'sf-tag sf-tag-warn' }, `${signedCount} / ${rows.length} signed`);

      const headLeft = el(
        'div',
        { class: 'sf-quarter-head-left' },
        el('h3', {}, quarterPeriodLabel(state.fiscalYear, q)),
        statusBadge,
      );

      /** @type {HTMLElement[]} */
      const headChildren = [headLeft];
      if (rows.length > 0) {
        const bulkLeaderBtn = el(
          'button',
          { type: 'button', class: 'button secondary sf-btn-sm' },
          `Sign all ${q} rows as project leader`,
        );
        bulkLeaderBtn.addEventListener('click', () => {
          const leaderName = state.projectLeaderName.trim() || 'Project leader';
          const stamp = nowUtcStamp();
          for (const r of rows) {
            const existing = state.signatures[r.key] ?? emptyQuarterSignoff();
            state.signatures[r.key] = {
              ...existing,
              leader: {
                signed: true,
                signerName: existing.leader.signerName.trim() || leaderName,
                signedAt: stamp,
                contentHash: r.currentHash,
              },
            };
          }
          persistState();
          void refreshComputedViews();
          showBanner(`Recorded project leader electronic sign-off for ${rows.length} employee(s) in ${q} ${state.fiscalYear}.`, 'success');
        });
        headChildren.push(bulkLeaderBtn);
      }

      const listBody = el('div', { class: 'sf-sign-list' });
      if (rows.length === 0) {
        listBody.appendChild(
          el('div', { class: 'sf-sign-row' }, el('p', { class: 'muted-note' }, `No hours logged in ${q} ${state.fiscalYear}. Enter employee hours in Step 2 or daily entries in Step 4.`)),
        );
      } else {
        for (const r of rows) {
          const rowBadge = r.status === 'signed'
            ? el('span', { class: 'sf-tag sf-tag-ok' }, 'Signed (dual)')
            : r.status === 'stale'
              ? el('span', { class: 'sf-tag sf-tag-danger' }, 'Modified after signing — re-sign')
              : r.status === 'partial'
                ? el('span', { class: 'sf-tag sf-tag-warn' }, 'Partially signed')
                : el('span', { class: 'sf-tag sf-tag-warn' }, 'Unsigned');

          const rowHead = el(
            'div',
            { class: 'sf-sign-row-head' },
            el(
              'div',
              { class: 'sf-sign-row-meta' },
              el('strong', {}, r.employeeName),
              el('span', {}, `· ${formatHours(r.hours)} h (${r.source === 'daily' ? `${r.dailyCount} daily entries` : 'manual quarter total'})`),
              el('span', {}, `· NOK ${formatNok(r.costNok)}`),
            ),
            el(
              'div',
              { class: 'sf-sign-row-meta' },
              rowBadge,
              el('span', { class: 'sf-sign-stamp' }, r.currentHash ? `SHA-256 ${r.currentHash.slice(0, 10)}` : ''),
            ),
          );

          const empSignBox = buildRoleSignBox({
            role: 'employee',
            title: 'Employee electronic sign-off',
            defaultSigner: r.employeeName,
            confirmText: `I confirm that the ${formatHours(r.hours)} hours recorded for ${q} ${state.fiscalYear} accurately reflect my R&D work on the approved SkatteFUNN project.`,
            row: r,
          });

          const ldrSignBox = buildRoleSignBox({
            role: 'leader',
            title: 'Project leader electronic sign-off',
            defaultSigner: state.projectLeaderName.trim() || 'Project leader',
            confirmText: `As project leader, I verify and approve ${r.employeeName}’s ${formatHours(r.hours)} R&D hours for ${q} ${state.fiscalYear} against the approved project plan.`,
            row: r,
          });

          listBody.appendChild(
            el('div', { class: 'sf-sign-row' }, rowHead, el('div', { class: 'sf-sign-boxes' }, empSignBox, ldrSignBox)),
          );
        }
      }

      groups.push(el('div', { class: 'sf-quarter-group' }, el('div', { class: 'sf-quarter-head' }, ...headChildren), listBody));
    }

    container.replaceChildren(...groups);
  }

  /**
   * Builds one electronic checkbox sign-off card (Employee or Project Leader).
   * @param {{
   *   role: 'employee' | 'leader',
   *   title: string,
   *   defaultSigner: string,
   *   confirmText: string,
   *   row: import('./rules.js').QuarterSignRow,
   * }} cfg
   */
  function buildRoleSignBox(cfg) {
    const { role, title, defaultSigner, confirmText, row } = cfg;
    const mark = row.signoff[role];
    const isValid = role === 'employee' ? row.employeeValid : row.leaderValid;
    const isStale = role === 'employee' ? row.employeeStale : row.leaderStale;
    const inputId = `sf-signer-${role}-${row.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const checkId = `sf-check-${role}-${row.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

    const signerInput = el('input', {
      id: inputId,
      type: 'text',
      value: mark.signerName || defaultSigner,
      placeholder: defaultSigner,
    });
    signerInput.addEventListener('change', () => {
      const existing = state.signatures[row.key] ?? emptyQuarterSignoff();
      existing[role] = { ...existing[role], signerName: signerInput.value.trim() };
      state.signatures[row.key] = existing;
      persistState();
    });

    const checkbox = el('input', { id: checkId, type: 'checkbox', checked: isValid });
    checkbox.addEventListener('change', () => {
      const existing = state.signatures[row.key] ?? emptyQuarterSignoff();
      if (checkbox.checked) {
        const signer = signerInput.value.trim() || defaultSigner;
        existing[role] = {
          signed: true,
          signerName: signer,
          signedAt: nowUtcStamp(),
          contentHash: row.currentHash,
        };
      } else {
        existing[role] = emptySignatureMark();
      }
      state.signatures[row.key] = existing;
      persistState();
      void refreshComputedViews();
    });

    const statusPill = isValid
      ? el('span', { class: 'sf-tag sf-tag-ok' }, 'Signed')
      : isStale
        ? el('span', { class: 'sf-tag sf-tag-danger' }, 'Re-sign needed')
        : el('span', { class: 'sf-tag' }, 'Not signed');

    const stampText = isValid
      ? `Signed by ${mark.signerName || defaultSigner} · ${mark.signedAt}`
      : isStale
        ? `Previous signature (${mark.signedAt}) invalidated by later edit. Tick checkbox again to re-sign.`
        : 'Tick checkbox to record electronic confirmation with UTC timestamp.';

    return el(
      'div',
      {
        class: 'sf-sign-box',
        'data-signed': isValid ? 'true' : 'false',
        'data-stale': isStale ? 'true' : 'false',
      },
      el('div', { class: 'sf-sign-box-title' }, el('span', {}, title), statusPill),
      el('div', { class: 'sf-sign-signer' }, el('label', { for: inputId }, 'Signer name'), signerInput),
      el('label', { class: 'sf-sign-check', for: checkId }, checkbox, el('span', {}, confirmText)),
      el('p', { class: 'sf-sign-stamp' }, stampText),
    );
  }

  /** @param {import('./rules.js').ReportSummary} summary */
  function updateLiveMetricsAndChecks(summary) {
    const setText = (/** @type {string} */ id, /** @type {string} */ text) => {
      const n = byId(id);
      if (n) n.textContent = text;
    };
    setText('sf-kpi-hours', `${formatHours(summary.totalEligibleHours)} h`);
    setText(
      'sf-kpi-hours-sub',
      summary.totalLoggedHours > summary.totalEligibleHours
        ? `Logged ${formatHours(summary.totalLoggedHours)} h (1 850 cap applied)`
        : 'Max 1 850 h / employee / year',
    );
    setText('sf-kpi-personnel', `NOK ${formatNok(summary.totalPersonnelNok)}`);
    setText('sf-kpi-direct', `NOK ${formatNok(summary.totalDirectCostsNok)}`);
    setText(
      'sf-kpi-direct-sub',
      `${summary.largeCostItems.length} item(s) > NOK 50 000`,
    );
    setText('sf-kpi-credit', `NOK ${formatNok(summary.estimatedTaxCreditNok)}`);
    setText(
      'sf-kpi-credit-sub',
      `Base: NOK ${formatNok(summary.costBaseCappedNok)}${summary.annualCapExceeded ? ' (capped 25M)' : ''}`,
    );
    setText('sf-kpi-signs', `${summary.fullySignedQuarterRows} / ${summary.activeQuarterRows}`);
    setText(
      'sf-kpi-signs-sub',
      summary.staleQuarterRows > 0
        ? `${summary.staleQuarterRows} modified — re-sign`
        : summary.activeQuarterRows > 0 && summary.fullySignedQuarterRows === summary.activeQuarterRows
          ? 'All active quarters signed'
          : 'Employee + project leader',
    );

    // Update live computed employee table cells without losing focus on inputs.
    for (const calc of summary.employees) {
      const rateCell = document.querySelector(`[data-emp-rate="${CSS.escape(calc.employee.id)}"]`);
      if (rateCell instanceof HTMLElement) updateEmployeeRateCell(rateCell, calc);
      const hrsCell = document.querySelector(`[data-emp-hours="${CSS.escape(calc.employee.id)}"]`);
      if (hrsCell instanceof HTMLElement) updateEmployeeHoursCell(hrsCell, calc);
      const costCell = document.querySelector(`[data-emp-cost="${CSS.escape(calc.employee.id)}"]`);
      if (costCell instanceof HTMLElement) updateEmployeeCostCell(costCell, calc);
    }

    const readiness = byId('sf-readiness');
    if (readiness) {
      readiness.replaceChildren(
        ...summary.readinessChecks.map((chk) =>
          el(
            'div',
            { class: 'sf-check-item', 'data-tone': chk.tone },
            el('strong', {}, `${chk.ok ? '✓ ' : '! '}${chk.label}`),
            el('span', {}, chk.detail),
          ),
        ),
      );
    }

    const warningsList = byId('sf-warnings');
    if (warningsList) {
      if (summary.warnings.length === 0) {
        warningsList.hidden = true;
        warningsList.replaceChildren();
      } else {
        warningsList.hidden = false;
        warningsList.replaceChildren(...summary.warnings.map((w) => el('li', {}, w)));
      }
    }
  }

  async function refreshComputedViews() {
    const ticket = ++renderTicket;
    const hashes = await computeAllQuarterHashes(state);
    if (ticket !== renderTicket) return;
    quarterHashes = hashes;
    const summary = computeReportSummary(state, quarterHashes);
    updateLiveMetricsAndChecks(summary);
    renderSigningPanels(summary);
  }

  function renderAllTables() {
    syncProjectInputsFromState();
    renderWorkPackages();
    renderEmployeesTable();
    renderDailyEmployeeSelect();
    renderDailyTable();
    renderCostsTable();
  }

  /** @param {HTMLElement | null} [previewContainer] */
  async function buildPdfDocument(previewContainer = null) {
    const hashes = await computeAllQuarterHashes(state);
    quarterHashes = hashes;
    const generatedAt = nowUtcStamp();
    const reportFingerprint = await sha256Hex(JSON.stringify({ state, hashes }));
    return generateSkattefunnPdf(state, {
      quarterHashes: hashes,
      reportFingerprint,
      generatedAt,
      previewContainer,
    });
  }

  async function refreshReaiProjects() {
    const statusEl = byId('sf-reai-status');
    const select = selectEl('sf-reai-project');
    if (statusEl) statusEl.textContent = 'Checking ReAI connection…';
    try {
      const res = await fetch('/app/skattefunn/reai-projects', {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const data = /** @type {{ connected?: boolean, companyName?: string, projects?: Array<{ id: number, name: string, number?: string | null }>, error?: string }} */ (
        await res.json()
      );
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (!data.connected) {
        if (select) {
          select.replaceChildren(el('option', { value: '0' }, 'Connect to ReAI to load projects'));
        }
        if (statusEl) statusEl.textContent = 'Connect to ReAI and choose a company above first.';
        return;
      }
      if (select) {
        const prev = select.value;
        const projects = Array.isArray(data.projects) ? data.projects : [];
        select.replaceChildren(
          el('option', { value: '0' }, `All projects (${data.companyName || 'connected company'})`),
          ...projects.map((p) => el('option', { value: String(p.id) }, `${p.number ? `${p.number} · ` : ''}${p.name}`)),
        );
        if (prev && projects.some((p) => String(p.id) === prev)) {
          select.value = prev;
        }
        if (statusEl) statusEl.textContent = `Loaded ${projects.length} active project(s) from ${data.companyName || 'ReAI'}.`;
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = err instanceof Error ? err.message : 'Could not load ReAI projects.';
    }
  }

  async function runReaiImport() {
    const statusEl = byId('sf-reai-status');
    const btn = /** @type {HTMLButtonElement | null} */ (byId('sf-reai-import-btn'));
    const year = Number(selectEl('sf-reai-year')?.value ?? state.fiscalYear);
    const projectId = Number(selectEl('sf-reai-project')?.value ?? '0');
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = 'Importing company, employees, salaries, timesheets and direct costs from ReAI…';
    try {
      const res = await fetch('/app/skattefunn/reai-import', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ year, projectId }),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = /** @type {Record<string, unknown>} */ (await res.json());
      if (!res.ok) {
        throw new Error(typeof payload.error === 'string' ? payload.error : `ReAI import failed (HTTP ${res.status}).`);
      }
      const prevProjectNo = state.projectNumber;
      const prevSignatures = state.signatures;
      state = normalizeState(payload);
      if (!state.projectNumber && prevProjectNo) state.projectNumber = prevProjectNo;
      state.signatures = prevSignatures;
      persistState();
      renderAllTables();
      await refreshComputedViews();
      const dailyDetails = /** @type {HTMLDetailsElement | null} */ (byId('sf-daily-details'));
      if (dailyDetails && state.dailyEntries.length > 0) dailyDetails.open = true;
      const meta = /** @type {{ employeeCount?: number, dailyEntryCount?: number, directCostCount?: number } | undefined} */ (payload.meta);
      const summaryMsg = `Imported from ReAI: ${meta?.employeeCount ?? state.employees.length} employee(s), ${meta?.dailyEntryCount ?? state.dailyEntries.length} daily timesheet entry/entries and ${meta?.directCostCount ?? state.directCosts.length} direct cost posting(s).`;
      if (statusEl) statusEl.textContent = summaryMsg;
      showBanner(summaryMsg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ReAI import failed.';
      if (statusEl) statusEl.textContent = msg;
      showBanner(msg, 'danger');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --- Wire top mode & toolbar actions ---
  byId('sf-mode-manual')?.addEventListener('click', () => setMode('manual'));
  byId('sf-mode-reai')?.addEventListener('click', () => {
    setMode('reai');
    void refreshReaiProjects();
  });

  byId('sf-reai-refresh-btn')?.addEventListener('click', () => void refreshReaiProjects());
  byId('sf-reai-import-btn')?.addEventListener('click', () => void runReaiImport());

  // Automatically refresh ReAI project dropdown after HTMX updates the ReAI connect panel.
  document.body.addEventListener('htmx:afterSwap', (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && (target.id === 'reai-connect' || target.closest('#sf-reai-section'))) {
      void refreshReaiProjects();
    }
  });

  byId('sf-load-sample')?.addEventListener('click', async () => {
    state = await buildSampleState(defaultYear);
    setMode('manual');
    persistState();
    renderAllTables();
    await refreshComputedViews();
    const dailyDetails = /** @type {HTMLDetailsElement | null} */ (byId('sf-daily-details'));
    if (dailyDetails) dailyDetails.open = true;
    showBanner('Loaded sample SkatteFUNN project (Nordic Sensor AS). Q1 and Q2 are signed; try ticking Q3/Q4 electronic sign-offs and downloading the auditor PDF.', 'success');
  });

  const saveJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2) + '\n'], { type: 'application/json' });
    triggerDownload(`${safeSlug(state)}.json`, blob);
    showBanner(`Saved project backup (${safeSlug(state)}.json).`, 'success');
  };
  byId('sf-save-json')?.addEventListener('click', saveJson);
  byId('sf-export-json')?.addEventListener('click', saveJson);

  const loadJsonInput = inputEl('sf-load-json');
  loadJsonInput?.addEventListener('change', async () => {
    const file = loadJsonInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state = normalizeState(parsed);
      setMode(state.mode);
      persistState();
      renderAllTables();
      await refreshComputedViews();
      showBanner(`Loaded SkatteFUNN project from ${file.name}.`, 'success');
    } catch {
      showBanner('Could not read that JSON file. Choose a backup saved by this SkatteFUNN app.', 'danger');
    } finally {
      loadJsonInput.value = '';
    }
  });

  byId('sf-reset')?.addEventListener('click', () => {
    state = createEmptyState(defaultYear);
    setMode('manual');
    persistState();
    renderAllTables();
    void refreshComputedViews();
    showBanner('Started a new blank SkatteFUNN report in manual mode.', 'info');
  });

  // --- Wire project metadata inputs ---
  /** @type {Array<[string, (v: string) => void, boolean]>} */
  const textBindings = [
    ['sf-company-name', (v) => { state.companyName = v; }, true],
    ['sf-org-number', (v) => { state.orgNumber = v; }, true],
    ['sf-fiscal-year', (v) => {
      const y = Math.trunc(Number(v));
      if (y >= 2015 && y <= 2099) {
        state.fiscalYear = y;
        renderEmployeesTable();
      }
    }, true],
    ['sf-project-number', (v) => { state.projectNumber = v; }, true],
    ['sf-project-title', (v) => { state.projectTitle = v; }, false],
    ['sf-approved-start', (v) => { state.approvedStart = v; }, false],
    ['sf-approved-end', (v) => { state.approvedEnd = v; }, false],
    ['sf-reai-ref', (v) => { state.reaiProjectRef = v; }, false],
    ['sf-leader-name', (v) => { state.projectLeaderName = v; }, true],
    ['sf-leader-email', (v) => { state.projectLeaderEmail = v; }, false],
    ['sf-other-support', (v) => { state.otherPublicSupportNok = Math.max(0, round2(Number(v) || 0)); }, true],
    ['sf-other-support-src', (v) => { state.otherPublicSupportSource = v; }, false],
    ['sf-auditor-notes', (v) => { state.auditorNotes = v; }, false],
  ];
  for (const [id, apply, recompute] of textBindings) {
    const node = byId(id);
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
      node.addEventListener('input', () => {
        apply(node.value);
        persistState();
        if (recompute) void refreshComputedViews();
      });
    }
  }

  // --- Work packages ---
  byId('sf-add-wp')?.addEventListener('click', () => {
    const nextNum = state.workPackages.length + 1;
    state.workPackages.push({ id: makeId('wp'), code: `AP${nextNum}`, title: '' });
    persistState();
    renderWorkPackages();
  });

  // --- Employees ---
  byId('sf-add-emp')?.addEventListener('click', () => {
    state.employees.push({
      id: makeId('emp'),
      name: '',
      email: '',
      kind: 'employee',
      annualSalaryFte: 0,
      ftePercent: 100,
      quarterHours: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
      reaiEmployeeId: null,
    });
    persistState();
    renderEmployeesTable();
    renderDailyEmployeeSelect();
    void refreshComputedViews();
  });

  // --- Part-time salary converter helper ---
  const updateConverter = () => {
    const actual = Number(inputEl('sf-conv-actual')?.value ?? '0');
    const pct = Number(inputEl('sf-conv-pct')?.value ?? '100');
    const out = byId('sf-conv-out');
    if (!out) return;
    if (actual > 0 && pct > 0 && pct <= 100) {
      const fte = round2((actual / pct) * 100);
      const rawRate = round2(fte * 0.0012);
      const capped = Math.min(MAX_HOURLY_RATE_NOK, rawRate);
      out.textContent = `100% FTE annual salary: NOK ${formatNok(fte)} → SkatteFUNN hourly rate: NOK ${formatNok(capped)}/h${rawRate > MAX_HOURLY_RATE_NOK ? ` (capped from NOK ${formatNok(rawRate)})` : ''}.`;
    } else {
      out.textContent = 'Enter salary and position % to calculate 100% FTE salary and SkatteFUNN hourly rate.';
    }
  };
  inputEl('sf-conv-actual')?.addEventListener('input', updateConverter);
  inputEl('sf-conv-pct')?.addEventListener('input', updateConverter);

  // --- Quarter signing filter tabs ---
  for (const tab of document.querySelectorAll('.sf-q-tab')) {
    tab.addEventListener('click', () => {
      const q = tab.getAttribute('data-quarter');
      activeQuarterFilter = q === 'Q1' || q === 'Q2' || q === 'Q3' || q === 'Q4' ? q : 'ALL';
      for (const other of document.querySelectorAll('.sf-q-tab')) {
        other.setAttribute('aria-pressed', other === tab ? 'true' : 'false');
      }
      renderSigningPanels(computeReportSummary(state, quarterHashes));
    });
  }

  // --- Daily timesheet entries ---
  byId('sf-de-add')?.addEventListener('click', () => {
    const date = inputEl('sf-de-date')?.value ?? '';
    const employeeId = selectEl('sf-de-emp')?.value ?? '';
    const wp = inputEl('sf-de-wp')?.value.trim() || 'AP1';
    const desc = inputEl('sf-de-desc')?.value.trim() || '';
    const hours = round2(Number(inputEl('sf-de-hours')?.value ?? '0'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !employeeId || hours <= 0 || hours > 24) {
      showBanner('Enter a valid date, employee and hours (0.25 to 24) to add a daily timesheet entry.', 'danger');
      return;
    }
    state.dailyEntries.push({ id: makeId('de'), date, employeeId, workPackage: wp, description: desc, hours });
    const descInput = inputEl('sf-de-desc');
    if (descInput) descInput.value = '';
    persistState();
    renderEmployeesTable();
    renderDailyTable();
    void refreshComputedViews();
    showBanner(`Added ${formatHours(hours)} h on ${date}.`, 'success');
  });

  const dailyCsvInput = inputEl('sf-de-csv');
  dailyCsvInput?.addEventListener('change', async () => {
    const file = dailyCsvInput.files?.[0];
    if (!file) return;
    try {
      const parsed = parseDailyCsv(await file.text());
      if (parsed.length === 0) {
        showBanner('No valid rows found in CSV. Use columns: Date;Employee;WorkPackage;Description;Hours', 'danger');
        return;
      }
      let added = 0;
      for (const row of parsed) {
        let emp = state.employees.find((e) => e.name.trim().toLowerCase() === row.employee.toLowerCase());
        if (!emp) {
          emp = {
            id: makeId('emp'),
            name: row.employee,
            email: '',
            kind: 'employee',
            annualSalaryFte: 0,
            ftePercent: 100,
            quarterHours: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
            reaiEmployeeId: null,
          };
          state.employees.push(emp);
        }
        state.dailyEntries.push({
          id: makeId('de'),
          date: row.date,
          employeeId: emp.id,
          workPackage: row.workPackage,
          description: row.description,
          hours: row.hours,
        });
        added++;
      }
      persistState();
      renderEmployeesTable();
      renderDailyEmployeeSelect();
      renderDailyTable();
      await refreshComputedViews();
      showBanner(`Imported ${added} daily timesheet row(s) from ${file.name}. Verify annual salaries in Step 2.`, 'success');
    } catch {
      showBanner('Could not parse the daily timesheet CSV.', 'danger');
    } finally {
      dailyCsvInput.value = '';
    }
  });

  byId('sf-de-clear')?.addEventListener('click', () => {
    state.dailyEntries = [];
    persistState();
    renderEmployeesTable();
    renderDailyTable();
    void refreshComputedViews();
    showBanner('Cleared daily timesheet log. Quarter totals now use the manual hours in Step 2.', 'info');
  });

  // --- Direct project costs ---
  byId('sf-add-cost')?.addEventListener('click', () => {
    const defaultDate = `${state.fiscalYear}-01-15`;
    state.directCosts.push({
      id: makeId('dc'),
      date: defaultDate,
      quarter: quarterOfDate(defaultDate) ?? 'Q1',
      category: 'external_rd',
      supplier: '',
      voucherRef: '',
      accountNumber: '6700',
      workPackage: state.workPackages[0]?.code ?? 'AP1',
      description: '',
      amountNok: 0,
    });
    persistState();
    renderCostsTable();
    void refreshComputedViews();
  });

  // --- Export: PDF download, PDF preview dialog, CSV download ---
  const downloadPdf = async () => {
    try {
      const pdfContent = await buildPdfDocument(null);
      const blob = new Blob([pdfContent], { type: 'application/pdf' });
      triggerDownload(`${safeSlug(state)}.pdf`, blob);
      showBanner(`Downloaded ${safeSlug(state)}.pdf for your auditor.`, 'success');
    } catch (err) {
      showBanner(err instanceof Error ? err.message : 'Could not generate PDF.', 'danger');
    }
  };

  byId('sf-download-pdf')?.addEventListener('click', () => void downloadPdf());
  byId('sf-dialog-download')?.addEventListener('click', () => void downloadPdf());

  const pdfDialog = /** @type {HTMLDialogElement | null} */ (byId('sf-pdf-dialog'));
  byId('sf-preview-pdf')?.addEventListener('click', async () => {
    const pagesContainer = byId('sf-pdf-pages');
    if (!pdfDialog || !pagesContainer) return;
    try {
      await buildPdfDocument(pagesContainer);
      pdfDialog.showModal();
    } catch (err) {
      showBanner(err instanceof Error ? err.message : 'Could not render PDF preview.', 'danger');
    }
  });
  byId('sf-dialog-close')?.addEventListener('click', () => pdfDialog?.close());

  byId('sf-download-csv')?.addEventListener('click', async () => {
    const hashes = await computeAllQuarterHashes(state);
    quarterHashes = hashes;
    const summary = computeReportSummary(state, hashes);
    const csv = buildAuditorCsv(state, summary);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerDownload(`${safeSlug(state)}.csv`, blob);
    showBanner(`Downloaded ${safeSlug(state)}.csv auditor workpaper.`, 'success');
  });

  // --- Initial render ---
  setMode(state.mode);
  renderAllTables();
  void refreshComputedViews();
}
