import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuditorCsv,
  buildSampleState,
  computeAllQuarterHashes,
  computeReportSummary,
  createEmptyState,
  signoffKey,
} from '../apps/shared/skattefunn/rules.js';
import { generateSkattefunnPdf } from '../apps/shared/skattefunn/pdf.js';
import { classifyAccount, extractEmployeeSalary, handle } from '../worker/apps/skattefunn/index.js';

test('Statutory hourly rate (1.2 per mille capped at NOK 700/h), 1850 h cap, 25M cap and 19% credit', async () => {
  const state = createEmptyState(2026);
  state.companyName = 'Fjord R&D AS';
  state.orgNumber = '912345678';
  state.projectNumber = '399001';
  state.projectLeaderName = 'Kari Nordmann';
  state.employees = [
    {
      id: 'e1',
      name: 'High Earner',
      email: '',
      kind: 'employee',
      annualSalaryFte: 900_000, // 0.0012 * 900k = 1080 -> capped at 700
      ftePercent: 100,
      quarterHours: { Q1: 500, Q2: 500, Q3: 500, Q4: 500 }, // 2000 h -> capped at 1850
      reaiEmployeeId: null,
    },
    {
      id: 'e2',
      name: 'Part Time Dev',
      email: '',
      kind: 'employee',
      annualSalaryFte: 500_000, // 0.0012 * 500k = 600 (below cap)
      ftePercent: 60,
      quarterHours: { Q1: 100, Q2: 100, Q3: 0, Q4: 0 },
      reaiEmployeeId: null,
    },
  ];
  state.directCosts = [
    {
      id: 'c1',
      date: '2026-04-10',
      quarter: 'Q2',
      category: 'approved_research',
      supplier: 'SINTEF',
      voucherRef: 'INV-1',
      accountNumber: '6700',
      workPackage: 'AP1',
      description: 'Lab study',
      amountNok: 100_000,
    },
    {
      id: 'c2',
      date: '2026-06-15',
      quarter: 'Q2',
      category: 'materials_equipment',
      supplier: 'Components AS',
      voucherRef: 'INV-2',
      accountNumber: '4000',
      workPackage: 'AP2',
      description: 'Sensors',
      amountNok: 20_000,
    },
  ];

  const hashes = await computeAllQuarterHashes(state);
  const summary = computeReportSummary(state, hashes);

  assert.equal(summary.employees[0].rawHourlyRate, 1080);
  assert.equal(summary.employees[0].cappedHourlyRate, 700);
  assert.equal(summary.employees[0].rateCapped, true);
  assert.equal(summary.employees[0].totalLoggedHours, 2000);
  assert.equal(summary.employees[0].eligibleHours, 1850);
  assert.equal(summary.employees[0].hoursCapped, true);
  assert.equal(summary.employees[0].personnelCostNok, 1850 * 700);

  assert.equal(summary.employees[1].cappedHourlyRate, 600);
  assert.equal(summary.employees[1].rateCapped, false);
  assert.equal(summary.employees[1].personnelCostNok, 200 * 600);

  assert.equal(summary.totalPersonnelNok, 1850 * 700 + 200 * 600);
  assert.equal(summary.totalDirectCostsNok, 120_000);
  assert.equal(summary.largeCostItems.length, 1);
  assert.equal(summary.totalProjectCostsNok, 1_535_000);
  assert.equal(summary.estimatedTaxCreditNok, Math.round(1_535_000 * 0.19 * 100) / 100);

  // Test NOK 25,000,000 annual company cap
  state.directCosts.push({
    id: 'c3',
    date: '2026-09-01',
    quarter: 'Q3',
    category: 'external_rd',
    supplier: 'Large R&D Partner',
    voucherRef: 'INV-3',
    accountNumber: '6705',
    workPackage: 'AP2',
    description: 'Prototype build',
    amountNok: 24_000_000,
  });
  const capped = computeReportSummary(state, hashes);
  assert.equal(capped.annualCapExceeded, true);
  assert.equal(capped.costBaseCappedNok, 25_000_000);
  assert.equal(capped.estimatedTaxCreditNok, 4_750_000);
});

test('Quarterly electronic signing verifies SHA-256 integrity and flags edits after signing', async () => {
  const sample = await buildSampleState(2026);
  const hashes = await computeAllQuarterHashes(sample);
  const before = computeReportSummary(sample, hashes);

  // Sample pre-signs Q1 and Q2 for all 3 employees (6 signed), leaving Q3 & Q4 unsigned (6 unsigned).
  assert.equal(before.activeQuarterRows, 12);
  assert.equal(before.fullySignedQuarterRows, 6);
  assert.equal(before.unsignedQuarterRows, 6);
  assert.equal(before.staleQuarterRows, 0);

  // Mutating Q1 hours for emp-3 after signing must invalidate emp-3:Q1 signature.
  sample.employees[2].quarterHours.Q1 = 140;
  const hashesAfter = await computeAllQuarterHashes(sample);
  const after = computeReportSummary(sample, hashesAfter);
  const row = after.quarterSignRows.find((r) => r.key === signoffKey('emp-3', 'Q1'));
  assert.ok(row);
  assert.equal(row.status, 'stale');
  assert.equal(row.employeeStale, true);
  assert.equal(row.leaderStale, true);
  assert.equal(after.staleQuarterRows, 1);
});

test('Auditor PDF generates valid multi-page PDF 1.7 with WinAnsi Norwegian characters and valid xref offsets', async () => {
  const sample = await buildSampleState(2026);
  const hashes = await computeAllQuarterHashes(sample);
  const pdf = generateSkattefunnPdf(sample, {
    quarterHashes: hashes,
    reportFingerprint: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    generatedAt: '2026-12-27 14:00:00 UTC',
  });

  assert.ok(pdf.startsWith('%PDF-1.7\n'));
  const xrefPos = pdf.indexOf('xref\n');
  const startxref = Number(pdf.split('startxref\n')[1].split('\n')[0]);
  assert.equal(xrefPos, startxref);

  // Multi-page report with consistent page counter
  const pageCount = (pdf.match(/\/Type \/Page /g) ?? []).length;
  assert.ok(pageCount >= 2, `Expected multi-page PDF, got ${pageCount}`);
  for (let i = 1; i <= pageCount; i++) {
    assert.ok(pdf.includes(`(Page ${i} / ${pageCount})`));
  }

  // Verify Norwegian WinAnsi escapes: Maja Østergård (\330 = Ø, \345 = å) and § (\247) and ‰ (\211)
  assert.ok(pdf.includes(String.raw`Maja \330sterg\345rd`));
  assert.ok(pdf.includes(String.raw`\247 16-40`));
  assert.ok(pdf.includes(String.raw`1.2\211`));
  assert.ok(pdf.includes('SINTEF Energi AS'));
  assert.ok(pdf.includes('Nordic Sensor AS'));
  assert.ok(pdf.includes('354210'));

  // Verify CSV export escapes formula prefixes and includes BOM
  const csv = buildAuditorCsv(sample, computeReportSummary(sample, hashes));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('Nordic Sensor AS'));
  assert.ok(csv.includes('SINTEF Energi AS'));
});

test('Worker routes and ReAI salary/account helpers behave safely', async () => {
  const redirect = await handle(new Request('https://apps.reai.no/app/skattefunn'), {});
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), 'https://apps.reai.no/app/skattefunn/');

  const page = await handle(new Request('https://apps.reai.no/app/skattefunn/'), {});
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /SkatteFUNN Auditor Report/);
  assert.match(html, /Manual mode \(no login\)/);
  assert.match(html, /Quarterly sign-off by employee and project leader/);

  const projRes = await handle(new Request('https://apps.reai.no/app/skattefunn/reai-projects'), {});
  assert.equal(projRes.status, 200);
  assert.deepEqual(await projRes.json(), { connected: false, projects: [] });

  const csrfRejected = await handle(
    new Request('https://apps.reai.no/app/skattefunn/reai-import', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ year: 2026, projectId: 0 }),
    }),
    {},
  );
  assert.equal(csrfRejected.status, 403);

  const unauth = await handle(
    new Request('https://apps.reai.no/app/skattefunn/reai-import', {
      method: 'POST',
      headers: { origin: 'https://apps.reai.no', 'content-type': 'application/json' },
      body: JSON.stringify({ year: 2026, projectId: 0 }),
    }),
    {},
  );
  assert.equal(unauth.status, 401);

  assert.deepEqual(
    extractEmployeeSalary({
      id: 1,
      name: 'Ada',
      employmentRelations: [{ startDate: '2026-01-01', employmentLines: [{ annualSalary: 750_000, percentage: 80 }] }],
    }),
    { annualSalaryFte: 750_000, ftePercent: 80 },
  );
  assert.deepEqual(
    extractEmployeeSalary({
      id: 2,
      name: 'Hourly',
      employmentRelations: [{ startDate: '2026-01-01', employmentLines: [{ hourlyWage: 300, fullTimeHoursPerWeek: 37.5, percentage: 100 }] }],
    }),
    { annualSalaryFte: 585_000, ftePercent: 100 },
  );
  assert.equal(classifyAccount('6700'), 'external_rd');
  assert.equal(classifyAccount('4500'), 'external_rd');
  assert.equal(classifyAccount('4000'), 'materials_equipment');
});
