// @ts-check
import {
  COST_CATEGORY_LABELS,
  LARGE_COST_ITEM_THRESHOLD_NOK,
  MAX_ANNUAL_COST_BASE_NOK,
  MAX_HOURLY_RATE_NOK,
  MAX_HOURS_PER_EMPLOYEE_YEAR,
  QUARTER_KEYS,
  computeReportSummary,
  entriesForEmployeeQuarter,
  formatHours,
  formatNok,
  quarterPeriodLabel,
} from './rules.js';

/** @type {Record<string, number>} */
const WINANSI_EXTRA = {
  '€': 0x80,
  '‚': 0x82,
  '„': 0x84,
  '…': 0x85,
  '‰': 0x89,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
};

/**
 * Normalizes text into characters representable by PDF WinAnsiEncoding.
 * @param {string} value
 * @returns {string}
 */
function sanitizeWinAnsi(value) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const code = ch.charCodeAt(0);
    if (ch === '\r' || ch === '\n' || ch === '\t') {
      out += ' ';
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += ch;
    } else if (Object.hasOwn(WINANSI_EXTRA, ch)) {
      out += ch;
    } else if (ch === '≤') {
      out += '<=';
    } else if (ch === '≥') {
      out += '>=';
    } else if (ch === '→') {
      out += '->';
    } else if (ch === '✓' || ch === '✔') {
      out += 'OK';
    } else {
      out += '?';
    }
  }
  return out;
}

/**
 * Encodes a string as an ASCII-only PDF literal string using WinAnsi octal escapes.
 * @param {string} value
 * @returns {string}
 */
function pdfLiteral(value) {
  const safe = sanitizeWinAnsi(value);
  let out = '(';
  for (const ch of safe) {
    const extra = Object.hasOwn(WINANSI_EXTRA, ch) ? WINANSI_EXTRA[ch] : undefined;
    const byte = extra ?? ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\' || byte < 0x20 || byte > 0x7e) {
      out += '\\' + byte.toString(8).padStart(3, '0');
    } else {
      out += ch;
    }
  }
  return out + ')';
}

/**
 * Estimates Helvetica width in points (slightly conservative to avoid clipping).
 * @param {string} text
 * @param {number} size
 * @param {boolean} [bold]
 */
function estimateWidth(text, size, bold = false) {
  let units = 0;
  for (const ch of text) {
    if ('ilI.,:;!|\' '.includes(ch)) units += 0.29;
    else if ('fjt()[]-'.includes(ch)) units += 0.36;
    else if ('mwMWÆØÅ@#%‰'.includes(ch)) units += 0.84;
    else if (ch >= 'A' && ch <= 'Z') units += 0.67;
    else units += 0.55;
  }
  return units * size * (bold ? 1.05 : 1);
}

/**
 * Word-wraps text to fit within maxWidth points.
 * @param {string} text
 * @param {number} maxWidth
 * @param {number} size
 * @param {boolean} [bold]
 * @returns {string[]}
 */
function wrapText(text, maxWidth, size, bold = false) {
  const clean = sanitizeWinAnsi(text).replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const words = clean.split(' ');
  /** @type {string[]} */
  const out = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (estimateWidth(candidate, size, bold) <= maxWidth) {
      line = candidate;
    } else {
      if (line) out.push(line);
      if (estimateWidth(word, size, bold) <= maxWidth) {
        line = word;
      } else {
        let rest = word;
        while (rest.length > 1 && estimateWidth(rest, size, bold) > maxWidth) {
          let cut = Math.max(1, Math.floor((maxWidth / estimateWidth(rest, size, bold)) * rest.length));
          while (cut > 1 && estimateWidth(rest.slice(0, cut), size, bold) > maxWidth) cut--;
          out.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        line = rest;
      }
    }
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** @param {string} rgb */
function rgbCss(rgb) {
  return 'rgb(' + rgb.split(' ').map((n) => Math.round(Number(n) * 255)).join(',') + ')';
}

const COLORS = {
  ink: '0.04 0.11 0.27',
  text: '0.10 0.15 0.24',
  muted: '0.33 0.39 0.49',
  brand: '0.18 0.43 0.91',
  brandDark: '0.12 0.33 0.77',
  brandSoft: '0.93 0.96 1.00',
  stripe: '0.96 0.98 1.00',
  line: '0.86 0.89 0.94',
  white: '1 1 1',
  okBg: '0.92 0.97 0.95',
  okText: '0.07 0.44 0.29',
  warnBg: '1.00 0.96 0.88',
  warnText: '0.54 0.35 0.00',
  dangerBg: '1.00 0.94 0.94',
  dangerText: '0.73 0.15 0.22',
};

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 34;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 72;
const BOTTOM_LIMIT = 788;

/**
 * @typedef {{
 *   type: 'text',
 *   text: string,
 *   x: number,
 *   y: number,
 *   size: number,
 *   color: string,
 *   bold: boolean,
 *   align: 'left' | 'right',
 * } | {
 *   type: 'rect',
 *   x: number,
 *   y: number,
 *   w: number,
 *   h: number,
 *   fill: string,
 *   stroke?: string,
 * }} DrawOp
 */

/**
 * @typedef {{
 *   key: string,
 *   label: string,
 *   width: number,
 *   align?: 'left' | 'right',
 * }} TableCol
 */

/**
 * Generates an auditor-ready multi-page SkatteFUNN PDF (PDF 1.7, zero dependencies)
 * and optionally paints an identical page-by-page preview onto `<canvas>` elements.
 * @param {import('./rules.js').ProjectState} state
 * @param {{
 *   quarterHashes?: Record<string, string>,
 *   reportFingerprint?: string,
 *   generatedAt?: string,
 *   previewContainer?: HTMLElement | null,
 * }} [options]
 * @returns {string}
 */
export function generateSkattefunnPdf(state, options = {}) {
  const summary = computeReportSummary(state, options.quarterHashes ?? {});
  const generatedAt = options.generatedAt ?? new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  const fingerprint = options.reportFingerprint ?? '';
  const projectRef = state.projectNumber.trim() ? `Project ${state.projectNumber.trim()}` : 'Project number pending';

  /** @type {DrawOp[][]} */
  const pages = [];
  /** @type {DrawOp[]} */
  let current = [];
  let y = TOP_Y;

  function newPage() {
    current = [];
    pages.push(current);
    y = TOP_Y;
  }

  /** @param {number} needed */
  function ensureSpace(needed) {
    if (y + needed > BOTTOM_LIMIT && y > TOP_Y + 4) {
      newPage();
    }
  }

  /** @param {number} x @param {number} top @param {number} w @param {number} h @param {string} fill @param {string} [stroke] */
  function drawRect(x, top, w, h, fill, stroke) {
    current.push(stroke ? { type: 'rect', x, y: top, w, h, fill, stroke } : { type: 'rect', x, y: top, w, h, fill });
  }

  /** @param {string} text @param {number} x @param {number} baselineY @param {number} size @param {string} [color] @param {boolean} [bold] @param {'left' | 'right'} [align] */
  function drawText(text, x, baselineY, size, color = COLORS.text, bold = false, align = 'left') {
    current.push({ type: 'text', text: sanitizeWinAnsi(text), x, y: baselineY, size, color, bold, align });
  }

  /** @param {string} heading @param {string} [subtitle] */
  function sectionBand(heading, subtitle) {
    ensureSpace(subtitle ? 96 : 80);
    drawRect(MARGIN_X, y, CONTENT_W, 22, COLORS.brandDark);
    drawText(heading, MARGIN_X + 8, y + 15, 10.5, COLORS.white, true);
    y += 26;
    if (subtitle) {
      const subLines = wrapText(subtitle, CONTENT_W, 8.2, false);
      for (const l of subLines) {
        drawText(l, MARGIN_X, y + 8, 8.2, COLORS.muted, false);
        y += 11;
      }
      y += 3;
    }
  }

  /**
   * Draws a paginated data table with repeating header row across page breaks.
   * @param {TableCol[]} columns
   * @param {Array<Record<string, string | { text: string, bold?: boolean, color?: string }>>} rows
   * @param {{ fontSize?: number, headerRepeatTitle?: string }} [cfg]
   */
  function drawTable(columns, rows, cfg = {}) {
    const fontSize = cfg.fontSize ?? 8;
    const lineH = fontSize + 2.8;
    const padX = 5;
    const padY = 4;

    const renderHeader = () => {
      const headerWrapped = columns.map((col) => wrapText(col.label, col.width - padX * 2, 7.3, true));
      const maxHeaderLines = Math.max(1, ...headerWrapped.map((l) => l.length));
      const headerH = maxHeaderLines * 9.5 + 7;
      drawRect(MARGIN_X, y, CONTENT_W, headerH, COLORS.brandSoft, COLORS.line);
      let cx = MARGIN_X;
      columns.forEach((col, i) => {
        const lines = headerWrapped[i] ?? [''];
        lines.forEach((line, li) => {
          const tx = col.align === 'right' ? cx + col.width - padX : cx + padX;
          drawText(line, tx, y + 10.5 + li * 9.5, 7.3, COLORS.ink, true, col.align ?? 'left');
        });
        cx += col.width;
      });
      y += headerH;
    };

    ensureSpace(36);
    renderHeader();

    rows.forEach((row, rowIdx) => {
      const cells = columns.map((col) => {
        const rawCell = row[col.key];
        const cell = typeof rawCell === 'string'
          ? { text: rawCell, bold: false, color: COLORS.text }
          : { text: rawCell?.text ?? '', bold: Boolean(rawCell?.bold), color: rawCell?.color ?? COLORS.text };
        return {
          ...cell,
          lines: wrapText(cell.text, col.width - padX * 2, fontSize, cell.bold),
        };
      });
      const maxLines = Math.max(1, ...cells.map((c) => c.lines.length));
      const rowH = maxLines * lineH + padY * 2;

      if (y + rowH > BOTTOM_LIMIT) {
        newPage();
        if (cfg.headerRepeatTitle) {
          drawText(cfg.headerRepeatTitle + ' (continued)', MARGIN_X, y + 10, 8.5, COLORS.muted, true);
          y += 16;
        }
        renderHeader();
      }

      const bg = rowIdx % 2 === 1 ? COLORS.stripe : COLORS.white;
      drawRect(MARGIN_X, y, CONTENT_W, rowH, bg, COLORS.line);
      let cx = MARGIN_X;
      columns.forEach((col, i) => {
        const cell = cells[i];
        if (!cell) return;
        cell.lines.forEach((line, li) => {
          const tx = col.align === 'right' ? cx + col.width - padX : cx + padX;
          drawText(line, tx, y + padY + fontSize + li * lineH - 1, fontSize, cell.color, cell.bold, col.align ?? 'left');
        });
        cx += col.width;
      });
      y += rowH;
    });
    y += 7;
  }

  newPage();

  // --- PAGE 1: TITLE BANNER & PROJECT METADATA ---
  drawRect(MARGIN_X, y, CONTENT_W, 56, COLORS.brandSoft, COLORS.line);
  drawText('SKATTEFUNN PROJECT COST & HOURS REPORT', MARGIN_X + 12, y + 18, 12.5, COLORS.ink, true);
  drawText(
    `Auditor Documentation Pack · Skatteloven § 16-40 / FSFIN § 16-40 · Fiscal Year ${state.fiscalYear}`,
    MARGIN_X + 12,
    y + 33,
    8.5,
    COLORS.muted,
    false,
  );
  drawText(
    `${state.companyName.trim() || 'Company not specified'} · Org. no. ${state.orgNumber.trim() || '—'} · ${projectRef}`,
    MARGIN_X + 12,
    y + 47,
    8.5,
    COLORS.brandDark,
    true,
  );
  y += 66;

  // --- KPI SUMMARY BOXES ---
  const kpis = [
    { label: 'TOTAL ELIGIBLE HOURS', value: `${formatHours(summary.totalEligibleHours)} h`, sub: `Logged: ${formatHours(summary.totalLoggedHours)} h (cap 1,850/yr)` },
    { label: 'PERSONNEL COSTS', value: `NOK ${formatNok(summary.totalPersonnelNok)}`, sub: '1.2‰ of 100% FTE salary (max 700/h)' },
    { label: 'TOTAL PROJECT COSTS', value: `NOK ${formatNok(summary.totalProjectCostsNok)}`, sub: summary.annualCapExceeded ? 'Capped at NOK 25,000,000' : 'Within NOK 25M annual limit' },
    { label: 'ESTIMATED TAX CREDIT (19%)', value: `NOK ${formatNok(summary.estimatedTaxCreditNok)}`, sub: `Signed: ${summary.fullySignedQuarterRows}/${summary.activeQuarterRows} employee-quarters` },
  ];
  const boxGap = 8;
  const boxW = (CONTENT_W - boxGap * 3) / 4;
  kpis.forEach((kpi, idx) => {
    const bx = MARGIN_X + idx * (boxW + boxGap);
    drawRect(bx, y, boxW, 50, COLORS.white, COLORS.line);
    drawText(kpi.label, bx + 7, y + 13, 6.7, COLORS.muted, true);
    drawText(kpi.value, bx + 7, y + 29, 9.8, COLORS.ink, true);
    drawText(kpi.sub, bx + 7, y + 42, 6.7, COLORS.muted, false);
  });
  y += 60;

  // --- SECTION 1: PROJECT & COMPANY IDENTIFICATION ---
  sectionBand('1. Project & Company Identification (Prosjekt- og selskapsopplysninger)');
  const wpSummary = state.workPackages.length > 0
    ? state.workPackages.map((w) => `${w.code}${w.title ? ': ' + w.title : ''}`).join(' | ')
    : 'Not specified';
  drawTable(
    [
      { key: 'k1', label: 'Field', width: 120 },
      { key: 'v1', label: 'Value', width: 143.5 },
      { key: 'k2', label: 'Field', width: 120 },
      { key: 'v2', label: 'Value', width: 143.5 },
    ],
    [
      {
        k1: { text: 'Company name', bold: true },
        v1: state.companyName.trim() || '—',
        k2: { text: 'Organization number', bold: true },
        v2: state.orgNumber.trim() || '—',
      },
      {
        k1: { text: 'Research Council Project No.', bold: true },
        v1: state.projectNumber.trim() || '—',
        k2: { text: 'Fiscal / Income year', bold: true },
        v2: String(state.fiscalYear),
      },
      {
        k1: { text: 'Project title', bold: true },
        v1: state.projectTitle.trim() || '—',
        k2: { text: 'Approved project period', bold: true },
        v2: `${state.approvedStart || '—'} to ${state.approvedEnd || '—'}`,
      },
      {
        k1: { text: 'Project leader', bold: true },
        v1: state.projectLeaderName.trim() || '—',
        k2: { text: 'Ledger / project reference', bold: true },
        v2: state.reaiProjectRef.trim() || (state.mode === 'reai' ? 'Imported from ReAI' : 'Manual entry'),
      },
      {
        k1: { text: 'Other public support', bold: true },
        v1: summary.otherPublicSupportNok > 0
          ? `NOK ${formatNok(summary.otherPublicSupportNok)}${state.otherPublicSupportSource ? ` (${state.otherPublicSupportSource})` : ''}`
          : 'NOK 0,00 (None reported)',
        k2: { text: 'Combined aid share', bold: true },
        v2: `${summary.combinedAidPercent.toFixed(2).replace('.', ',')} % of eligible costs`,
      },
      {
        k1: { text: 'Approved work packages', bold: true },
        v1: wpSummary,
        k2: { text: 'Report generated', bold: true },
        v2: generatedAt,
      },
    ],
    { fontSize: 7.8 },
  );

  // --- SECTION 2: COST SUMMARY & TAX CREDIT CALCULATION ---
  sectionBand(
    '2. Project Account Summary & Deduction Base (Prosjektregnskap og skattefradrag)',
    'Amounts in NOK excluding deductible VAT. Statutory personnel hourly rate includes payroll taxes, pension and general overhead per FSFIN § 16-40-6.',
  );
  drawTable(
    [
      { key: 'cat', label: 'Cost Category', width: 325 },
      { key: 'basis', label: 'Statutory Rule / Notes', width: 110 },
      { key: 'nok', label: 'Amount (NOK)', width: 92, align: 'right' },
    ],
    [
      {
        cat: 'Own personnel & related-party R&D hours',
        basis: `${formatHours(summary.totalEligibleHours)} eligible h`,
        nok: formatNok(summary.totalPersonnelNok),
      },
      {
        cat: COST_CATEGORY_LABELS.approved_research,
        basis: 'Actual cost excl. VAT',
        nok: formatNok(summary.totalApprovedResearchNok),
      },
      {
        cat: COST_CATEGORY_LABELS.external_rd,
        basis: 'Actual cost excl. VAT',
        nok: formatNok(summary.totalExternalRdNok),
      },
      {
        cat: COST_CATEGORY_LABELS.materials_equipment,
        basis: 'Direct project costs',
        nok: formatNok(summary.totalMaterialsNok),
      },
      {
        cat: { text: 'Total eligible project costs (Sum prosjektkostnader)', bold: true },
        basis: { text: 'Before annual cap', bold: true },
        nok: { text: formatNok(summary.totalProjectCostsNok), bold: true },
      },
      {
        cat: 'Statutory annual company cost ceiling (Maksimal ramme)',
        basis: `Max NOK ${formatNok(MAX_ANNUAL_COST_BASE_NOK)}`,
        nok: formatNok(summary.costBaseCappedNok),
      },
      {
        cat: { text: 'Estimated SkatteFUNN tax credit (19 % · Skatteloven § 16-40)', bold: true, color: COLORS.brandDark },
        basis: { text: 'Subject to auditor attestation', bold: true, color: COLORS.brandDark },
        nok: { text: formatNok(summary.estimatedTaxCreditNok), bold: true, color: COLORS.brandDark },
      },
      {
        cat: 'Other public support (Annen offentlig støtte)',
        basis: state.otherPublicSupportSource.trim() || 'Check EØS aid cap',
        nok: formatNok(summary.otherPublicSupportNok),
      },
    ],
    { fontSize: 8 },
  );

  // --- SECTION 3: PERSONNEL COSTS & HOURLY RATE CALCULATION ---
  sectionBand(
    '3. Personnel Costs & Statutory Hourly Rates (Personalkostnader og timesatser)',
    `Hourly rate = 1.2‰ of agreed actual 100% FTE gross annual salary, capped at NOK ${MAX_HOURLY_RATE_NOK}/h. Maximum ${MAX_HOURS_PER_EMPLOYEE_YEAR} hours per employee per calendar year.`,
  );
  if (summary.employees.length === 0) {
    drawText('No employees recorded.', MARGIN_X, y + 10, 8.5, COLORS.muted);
    y += 18;
  } else {
    drawTable(
      [
        { key: 'name', label: 'Employee', width: 98 },
        { key: 'sal', label: '100% FTE Salary', width: 64, align: 'right' },
        { key: 'rate', label: 'Rate (max 700)', width: 52, align: 'right' },
        { key: 'q1', label: 'Q1 h', width: 34, align: 'right' },
        { key: 'q2', label: 'Q2 h', width: 34, align: 'right' },
        { key: 'q3', label: 'Q3 h', width: 34, align: 'right' },
        { key: 'q4', label: 'Q4 h', width: 34, align: 'right' },
        { key: 'elig', label: 'Elig. h', width: 42, align: 'right' },
        { key: 'note', label: 'Caps / Kind', width: 65 },
        { key: 'cost', label: 'Cost (NOK)', width: 70, align: 'right' },
      ],
      [
        ...summary.employees.map((e) => {
          const flags = [];
          if (e.employee.kind === 'related_party') flags.push('Related');
          if (e.rateCapped) flags.push('700 cap');
          if (e.hoursCapped) flags.push(`1850 cap (${formatHours(e.totalLoggedHours)})`);
          return {
            name: e.employee.name.trim() || 'Unnamed',
            sal: formatNok(e.employee.annualSalaryFte),
            rate: formatNok(e.cappedHourlyRate),
            q1: formatHours(e.quarterHours.Q1),
            q2: formatHours(e.quarterHours.Q2),
            q3: formatHours(e.quarterHours.Q3),
            q4: formatHours(e.quarterHours.Q4),
            elig: formatHours(e.eligibleHours),
            note: flags.length ? flags.join(', ') : `${e.employee.ftePercent}% FTE`,
            cost: { text: formatNok(e.personnelCostNok), bold: true },
          };
        }),
        {
          name: { text: 'TOTAL', bold: true },
          sal: '',
          rate: '',
          q1: { text: formatHours(summary.employees.reduce((s, e) => s + e.quarterHours.Q1, 0)), bold: true },
          q2: { text: formatHours(summary.employees.reduce((s, e) => s + e.quarterHours.Q2, 0)), bold: true },
          q3: { text: formatHours(summary.employees.reduce((s, e) => s + e.quarterHours.Q3, 0)), bold: true },
          q4: { text: formatHours(summary.employees.reduce((s, e) => s + e.quarterHours.Q4, 0)), bold: true },
          elig: { text: formatHours(summary.totalEligibleHours), bold: true },
          note: '',
          cost: { text: formatNok(summary.totalPersonnelNok), bold: true, color: COLORS.brandDark },
        },
      ],
      { fontSize: 7.4, headerRepeatTitle: '3. Personnel Costs & Statutory Hourly Rates' },
    );
  }

  // --- SECTION 4: QUARTERLY ELECTRONIC SIGN-OFF REGISTER ---
  sectionBand(
    '4. Quarterly Electronic Sign-Off Register (Kvartalsvis elektronisk signering)',
    'FSFIN § 16-40 requires timesheets to be signed continuously and at least quarterly by both the employee and project leader, with dates recorded. Each sign-off stores a SHA-256 verification digest of that employee-quarter record.',
  );
  const activeSigns = summary.quarterSignRows.filter((r) => r.hours > 0);
  if (activeSigns.length === 0) {
    drawText('No employee-quarters with logged hours.', MARGIN_X, y + 10, 8.5, COLORS.muted);
    y += 18;
  } else {
    drawTable(
      [
        { key: 'period', label: 'Quarter', width: 58 },
        { key: 'emp', label: 'Employee', width: 84 },
        { key: 'hrs', label: 'Hours', width: 40, align: 'right' },
        { key: 'empSign', label: 'Employee Sign-Off (Checkbox + UTC)', width: 132 },
        { key: 'ldrSign', label: 'Project Leader Sign-Off (Checkbox + UTC)', width: 132 },
        { key: 'status', label: 'Status / SHA-256', width: 81 },
      ],
      activeSigns.map((r) => {
        const empLine = r.employeeValid
          ? `[X] ${r.signoff.employee.signerName || r.employeeName} · ${r.signoff.employee.signedAt}`
          : r.employeeStale
            ? `[!] Modified after signing (${r.signoff.employee.signedAt})`
            : '[ ] Not signed';
        const ldrLine = r.leaderValid
          ? `[X] ${r.signoff.leader.signerName || state.projectLeaderName || 'Project leader'} · ${r.signoff.leader.signedAt}`
          : r.leaderStale
            ? `[!] Modified after signing (${r.signoff.leader.signedAt})`
            : '[ ] Not signed';
        const statusColor = r.status === 'signed'
          ? COLORS.okText
          : r.status === 'stale'
            ? COLORS.dangerText
            : COLORS.warnText;
        const statusText = r.status === 'signed'
          ? `SIGNED\n${r.currentHash.slice(0, 12)}`
          : r.status === 'stale'
            ? 'RE-SIGN REQ.'
            : r.status === 'partial'
              ? 'PARTIAL'
              : 'UNSIGNED';
        return {
          period: `${r.quarter} ${state.fiscalYear}`,
          emp: `${r.employeeName} (${r.source})`,
          hrs: formatHours(r.hours),
          empSign: { text: empLine, color: r.employeeValid ? COLORS.okText : COLORS.warnText },
          ldrSign: { text: ldrLine, color: r.leaderValid ? COLORS.okText : COLORS.warnText },
          status: { text: statusText, bold: true, color: statusColor },
        };
      }),
      { fontSize: 7.2, headerRepeatTitle: '4. Quarterly Electronic Sign-Off Register' },
    );
  }

  // --- SECTION 5: DIRECT COSTS & PURCHASED R&D SPECIFICATION ---
  sectionBand(
    '5. Purchased R&D & Direct Project Costs (Innkjøpt FoU og direkte kostnader)',
    `Single cost items exceeding NOK ${formatNok(LARGE_COST_ITEM_THRESHOLD_NOK)} require explicit itemization for the auditor and are marked [>50k].`,
  );
  if (state.directCosts.length === 0) {
    drawText('No purchased R&D or other direct project costs registered.', MARGIN_X, y + 10, 8.5, COLORS.muted);
    y += 18;
  } else {
    drawTable(
      [
        { key: 'date', label: 'Date / Q', width: 56 },
        { key: 'cat', label: 'Category', width: 92 },
        { key: 'sup', label: 'Supplier & Voucher', width: 100 },
        { key: 'acc', label: 'Acct / WP', width: 52 },
        { key: 'desc', label: 'Description', width: 152 },
        { key: 'nok', label: 'Amount (NOK)', width: 75, align: 'right' },
      ],
      [
        ...state.directCosts.map((c) => {
          const isLarge = Math.abs(c.amountNok) > LARGE_COST_ITEM_THRESHOLD_NOK;
          return {
            date: `${c.date}\n${c.quarter}`,
            cat: c.category === 'approved_research'
              ? 'Approved research inst.'
              : c.category === 'external_rd'
                ? 'External R&D supplier'
                : 'Direct materials/equip.',
            sup: `${c.supplier || '—'}${c.voucherRef ? ` (${c.voucherRef})` : ''}`,
            acc: `${c.accountNumber || '—'}${c.workPackage ? ` / ${c.workPackage}` : ''}`,
            desc: `${isLarge ? '[>50k] ' : ''}${c.description || '—'}`,
            nok: { text: formatNok(c.amountNok), bold: isLarge, color: isLarge ? COLORS.warnText : COLORS.text },
          };
        }),
        {
          date: { text: 'TOTAL', bold: true },
          cat: '',
          sup: `${state.directCosts.length} item(s)`,
          acc: summary.largeCostItems.length ? `${summary.largeCostItems.length} >50k` : '',
          desc: { text: 'Total purchased R&D and direct project costs (excl. VAT)', bold: true },
          nok: { text: formatNok(summary.totalDirectCostsNok), bold: true, color: COLORS.brandDark },
        },
      ],
      { fontSize: 7.4, headerRepeatTitle: '5. Purchased R&D & Direct Project Costs' },
    );
  }

  // --- SECTION 6: DAILY TIMESHEET APPENDIX (WHEN PRESENT) ---
  if (state.dailyEntries.length > 0) {
    sectionBand(
      '6. Appendix: Daily Timesheet Log (Vedlegg: Daglige timelister)',
      'Day-by-day project hours linked to work packages and activities supporting the quarterly sign-offs in Section 4.',
    );
    /** @type {Array<Record<string, string | { text: string, bold?: boolean, color?: string }>>} */
    const dailyRows = [];
    for (const q of QUARTER_KEYS) {
      for (const emp of state.employees) {
        const items = entriesForEmployeeQuarter(state.dailyEntries, emp.id, state.fiscalYear, q);
        if (items.length === 0) continue;
        let qSum = 0;
        for (const item of items) {
          qSum += item.hours;
          dailyRows.push({
            date: item.date,
            q: quarterPeriodLabel(state.fiscalYear, q),
            emp: emp.name.trim() || 'Unnamed',
            wp: item.workPackage || '—',
            desc: item.description || '—',
            hrs: formatHours(item.hours),
          });
        }
        dailyRows.push({
          date: { text: `${q} subtotal`, bold: true },
          q: '',
          emp: { text: emp.name.trim() || 'Unnamed', bold: true },
          wp: '',
          desc: { text: `${items.length} daily entry/entries`, bold: true },
          hrs: { text: formatHours(qSum), bold: true, color: COLORS.brandDark },
        });
      }
    }
    if (dailyRows.length > 0) {
      drawTable(
        [
          { key: 'date', label: 'Date', width: 58 },
          { key: 'q', label: 'Quarter', width: 78 },
          { key: 'emp', label: 'Employee', width: 92 },
          { key: 'wp', label: 'Work Pkg', width: 52 },
          { key: 'desc', label: 'R&D Activity Description', width: 202 },
          { key: 'hrs', label: 'Hours', width: 45, align: 'right' },
        ],
        dailyRows,
        { fontSize: 7.3, headerRepeatTitle: '6. Appendix: Daily Timesheet Log' },
      );
    }
  }

  // --- FINAL SECTION: COMPLIANCE CHECKLIST, NOTES & AUDITOR ATTESTATION BLOCK ---
  const finalSecNum = state.dailyEntries.length > 0 ? 7 : 6;
  sectionBand(
    `${finalSecNum}. Auditor Notes & Attestation Reference (Kontrollpunkter og revisorattestasjon)`,
    'Formal SkatteFUNN attestation (ISRS 4400) is submitted digitally by a state-authorized auditor in Altinn together with the tax return.',
  );

  // Compliance checks summary
  for (const check of summary.readinessChecks) {
    ensureSpace(24);
    const bg = check.tone === 'success' ? COLORS.okBg : check.tone === 'danger' ? COLORS.dangerBg : COLORS.warnBg;
    const fg = check.tone === 'success' ? COLORS.okText : check.tone === 'danger' ? COLORS.dangerText : COLORS.warnText;
    drawRect(MARGIN_X, y, CONTENT_W, 20, bg, COLORS.line);
    drawText(`${check.ok ? '[OK]' : '[CHECK]'} ${check.label}: ${check.detail}`, MARGIN_X + 7, y + 13, 7.6, fg, true);
    y += 23;
  }

  if (state.excludedPayrollNote.trim() || state.auditorNotes.trim()) {
    const noteText = [state.auditorNotes.trim(), state.excludedPayrollNote.trim()].filter(Boolean).join(' | ');
    const noteLines = wrapText(noteText, CONTENT_W - 14, 7.8, false);
    const boxH = noteLines.length * 10.5 + 18;
    ensureSpace(boxH + 8);
    drawRect(MARGIN_X, y, CONTENT_W, boxH, COLORS.stripe, COLORS.line);
    drawText('Project accounting & reconciliation notes:', MARGIN_X + 7, y + 12, 7.8, COLORS.ink, true);
    noteLines.forEach((line, idx) => {
      drawText(line, MARGIN_X + 7, y + 23 + idx * 10.5, 7.8, COLORS.text, false);
    });
    y += boxH + 10;
  }

  ensureSpace(92);
  drawRect(MARGIN_X, y, CONTENT_W, 84, COLORS.white, COLORS.line);
  drawText('Management & Project Leader Confirmation', MARGIN_X + 10, y + 14, 8.5, COLORS.ink, true);
  drawText(
    'We confirm that the project account is maintained separately from ordinary operations, that reported costs are actual and directly linked',
    MARGIN_X + 10,
    y + 27,
    7.6,
    COLORS.text,
  );
  drawText(
    'to the approved SkatteFUNN project, and that other public support has been disclosed accurately for state-aid verification.',
    MARGIN_X + 10,
    y + 37,
    7.6,
    COLORS.text,
  );
  drawRect(MARGIN_X + 10, y + 63, 210, 0.7, COLORS.muted);
  drawRect(MARGIN_X + 245, y + 63, 270, 0.7, COLORS.muted);
  drawText(`Project leader: ${state.projectLeaderName.trim() || '______________________'}`, MARGIN_X + 10, y + 75, 7.6, COLORS.muted);
  drawText('Auditor review / Altinn attestation reference (ISRS 4400)', MARGIN_X + 245, y + 75, 7.6, COLORS.muted);
  y += 92;

  if (fingerprint) {
    ensureSpace(16);
    drawText(`Document SHA-256 fingerprint: ${fingerprint}`, MARGIN_X, y + 10, 7, COLORS.muted);
  }

  // --- SERIALIZE TO PDF 1.7 + OPTIONAL CANVAS PREVIEW ---
  const objects = [
    '',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  const fonts = '/Font << /Helv 3 0 R /Bold 4 0 R >>';
  /** @type {string[]} */
  const pageRefs = [];

  /** @param {string} commands */
  function addStream(commands) {
    return objects.push(`<< /Length ${commands.length} >>\nstream\n${commands}endstream`);
  }

  if (options.previewContainer) {
    options.previewContainer.replaceChildren();
  }

  const totalPages = pages.length;

  pages.forEach((ops, pageIndex) => {
    const pageObjNum = objects.push('');
    pageRefs.push(`${pageObjNum} 0 R`);

    let drawing = '';
    const canvas = options.previewContainer ? document.createElement('canvas') : null;
    const ctx = canvas?.getContext('2d') ?? null;
    if (canvas && ctx) {
      canvas.width = PAGE_W * 2;
      canvas.height = PAGE_H * 2;
      ctx.scale(2, 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
      canvas.setAttribute('aria-label', `SkatteFUNN report page ${pageIndex + 1} of ${totalPages}`);
      options.previewContainer?.appendChild(canvas);
    }

    /** @param {string} text @param {number} x @param {number} topY @param {number} size @param {string} color @param {boolean} bold @param {'left' | 'right'} align */
    const paintText = (text, x, topY, size, color, bold, align) => {
      const pdfY = PAGE_H - topY;
      const w = align === 'right' ? estimateWidth(text, size, bold) : 0;
      const drawX = align === 'right' ? x - w : x;
      drawing += `${color} rg BT /${bold ? 'Bold' : 'Helv'} ${size} Tf ${drawX.toFixed(2)} ${pdfY.toFixed(2)} Td ${pdfLiteral(text)} Tj ET\n`;
      if (ctx) {
        ctx.fillStyle = rgbCss(color);
        ctx.font = `${bold ? '700 ' : ''}${size}px ui-sans-serif, -apple-system, Helvetica, Arial, sans-serif`;
        ctx.textAlign = align;
        ctx.fillText(text, x, topY);
        ctx.textAlign = 'left';
      }
    };

    /** @param {number} x @param {number} topY @param {number} w @param {number} h @param {string} fill @param {string} [stroke] */
    const paintRect = (x, topY, w, h, fill, stroke) => {
      const pdfY = PAGE_H - topY - h;
      drawing += `${fill} rg ${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`;
      if (stroke) {
        drawing += `0.5 w ${stroke} RG ${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S\n`;
      }
      if (ctx) {
        ctx.fillStyle = rgbCss(fill);
        ctx.fillRect(x, topY, w, h);
        if (stroke) {
          ctx.strokeStyle = rgbCss(stroke);
          ctx.lineWidth = 0.6;
          ctx.strokeRect(x, topY, w, h);
        }
      }
    };

    // Running page header
    paintRect(MARGIN_X, 24, 20, 20, COLORS.brand);
    paintText('r', MARGIN_X + 6.5, 39, 14, COLORS.white, true, 'left');
    paintText('ReAI · SkatteFUNN Auditor Documentation', MARGIN_X + 28, 38, 10.5, COLORS.ink, true, 'left');
    paintText(`${projectRef} · FY ${state.fiscalYear}`, PAGE_W - MARGIN_X, 38, 8.5, COLORS.muted, true, 'right');
    paintRect(MARGIN_X, 52, CONTENT_W, 1, COLORS.line);

    // Body ops
    for (const op of ops) {
      if (op.type === 'rect') {
        paintRect(op.x, op.y, op.w, op.h, op.fill, op.stroke);
      } else {
        paintText(op.text, op.x, op.y, op.size, op.color, op.bold, op.align);
      }
    }

    // Running page footer
    paintRect(MARGIN_X, 804, CONTENT_W, 0.8, COLORS.brand);
    paintText(
      `SkatteFUNN (${state.companyName.trim() || 'Draft'}) · Generated ${generatedAt} · apps.reai.no/app/skattefunn/`,
      MARGIN_X,
      820,
      7.4,
      COLORS.muted,
      false,
      'left',
    );
    paintText(`Page ${pageIndex + 1} / ${totalPages}`, PAGE_W - MARGIN_X, 820, 7.8, COLORS.ink, true, 'right');

    const contentsRef = addStream(drawing);
    objects[pageObjNum - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << ${fonts} >> /Contents ${contentsRef} 0 R >>`;
  });

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageRefs.length} >>`;

  let file = '%PDF-1.7\n';
  let offsets = '0000000000 65535 f \n';
  objects.forEach((body, i) => {
    offsets += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const size = objects.length + 1;
  return (
    file +
    `xref\n0 ${size}\n` +
    offsets +
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`
  );
}
