// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { errorResponse, HttpError, requireSameOrigin } from '../../lib/http.js';
import { reaiRequest } from '../../lib/reai.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';
import { certificatePage } from './certificate.js';
import { signingPage } from './signing.js';
import { categories, loadReport, matches, worksheet } from './report.js';

const base = '/app/dmp/';
const title = 'Pharmacy reporting';
const description = 'Reconcile the 2026 figures for one Norwegian pharmacy and collect signatures on the completed DMP form.';
const guidance = 'https://www.dmp.no/tilvirkning-import-og-salg/apotekokonomi/regnskapsrapportering-for-apotek';
const source = 'https://github.com/beint-no/reai-apps/tree/main/web/worker/apps/dmp';

/** @param {string} heading @param {import('../../lib/html.js').HtmlValue} body @param {string} [subtitle] */
function page(heading, body, subtitle = '') {
  return htmlResponse(appShell({ title, description, activePath: base, body: html`
    <section class="app-intro">
      <p class="eyebrow">NORWAY · DMP · 2026</p>
      <h1>${heading}</h1>
      <p class="lead">${subtitle || description}</p>
    </section>
    <div class="stack" style="grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere">
      ${body}
      <div class="inline-row">
        ${heading !== title && html`<a href="${base}">← Pharmacy reporting</a>`}
        <a href="${guidance}">DMP guidance and forms ↗</a>
        <a href="${source}">Source and mapping notes ↗</a>
      </div>
    </div>` }));
}

/** @param {import('../../lib/types.d.ts').SessionData|null} session */
function home(session) {
  return page(title, html`
    ${renderConnectPanel(session, { clientId: 'reai-dmp-web', clientName: 'ReAI DMP Pharmacy Reporting' })}
    ${reaiCard({ title: 'Prepare the annual figures', eyebrow: 'STEP 1', body: html`
      <p>Use one NOK company per pharmacy. Review the optional subaccounts before booking sales, purchases and manager wages. You can run the worksheet without creating anything.</p>
      <div class="inline-row">
        <a href="${base}setup" class="button secondary">Review subaccounts</a>
        <a href="${base}report" class="button primary">Generate worksheet</a>
        <a href="${base}sample">View sample</a>
      </div>` })}
    ${reaiCard({ title: 'Sign the official PDF', eyebrow: 'STEP 2', body: html`
      <p>Complete <a href="${guidance}">DMP’s Excel workbook</a> for financial year 2026 when published. Check the year inside the workbook. Save the completed form as a PDF with the information sheet first.</p>
      <p>Sign locally with a personal certificate and send the PDF to your auditor. You can also sign electronically through ReAI and invite the auditor by email. Confirm the method with your auditor before signing.</p>
      <div class="inline-row">
        <a class="button primary" href="${base}certificate">Sign in browser</a>
        <a class="button secondary" href="${base}sign">Manage signatures in ReAI</a>
      </div>` })}
  `);
}

/** @param {import('../../lib/types.d.ts').ReAITenant|null} company @param {import('./report.js').Subaccount[]} existing */
function setup(company, existing) {
  const missing = categories.filter(c => !existing.some(a => matches(c, a)));
  return page('Review subaccounts', reaiCard({
    title: 'Optional subaccounts',
    badge: reaiBadge({ text: company ? `${categories.length - missing.length} of ${categories.length} present` : 'Preview' }),
    body: html`
      <p>Check for equivalent accounts with other names first. The app matches each name to its ReAI parent account. Keep the names unchanged for reporting.</p>
      <p>Creating these entries leaves the standard chart, earlier vouchers and automatic payroll unchanged. Verify each posting and the DMP codes with your accountant.</p>
      <form method="post" action="${base}setup" class="stack-sm">
        ${company && html`<input type="hidden" name="company" value="${company.id}">`}
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>ReAI</th><th>Subaccount</th><th>Line</th>${company && html`<th>Add</th>`}</tr></thead>
          <tbody>${categories.map(c => html`<tr><td>${c.accountNumber}</td>
            <td>${company && missing.includes(c) ? html`<label for="code-${c.code}">${c.name}</label>` : c.name}</td><td>${c.line}</td>
            ${company && html`<td>${missing.includes(c) ? html`<input type="checkbox" id="code-${c.code}" name="code" value="${c.code}" checked>` : 'Exists'}</td>`}
          </tr>`)}</tbody>
        </table></div>
        <div class="inline-row">
          ${!company ? html`<a class="button primary" href="${base}">Connect to ReAI →</a>` : missing.length ? html`<button type="submit" class="button primary">Create selected in ${company.companyName}</button>` : reaiBadge({ tone: 'success', text: 'Setup complete' })}
          ${company ? html`<a href="${base}report">Generate worksheet →</a>` : html`<a href="${base}sample">View sample →</a>`}
        </div>
      </form>`,
  }), company?.companyName ?? 'Preview the proposed mapping. Connect a company to select and create subaccounts.');
}

/** @typedef {Awaited<ReturnType<typeof loadReport>>} Report */
/** @param {number} n */
const amount = n => (n / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** @param {number} n */
const thousands = n => Math.sign(n) * Math.round(Math.abs(n) / 100000);

/** @param {Report} report @param {string} company */
function csv(report, company) {
  /** @param {string} text */
  const quote = text => '"' + text.replace(/[\r\n]/g, ' ').replace(/^\s*[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  /** @param {number} n */
  const decimal = n => (n / 100).toFixed(2).replace('.', ',');
  const rows = [
    'DMP 2026 worksheet;' + quote(company),
    'Line;Item;NOK;NOK thousands',
    ...report.lines.map(l => [l.code, quote(l.title), decimal(l.value), thousands(l.value)].join(';')),
    '', 'Source details;ReAI;Subaccount;NOK;Entries',
    ...report.rows.map(r => [r.line, r.number, quote(r.name), decimal(r.value), r.count].join(';')),
    '', 'Manual allocations;ReAI;Subaccount;Debit-positive NOK;Destination',
    ...report.sources.map(r => ['Source', r.number, quote(r.name), decimal(r.value), r.selected].join(';')),
    '', 'Review amounts use debit-positive signs and are excluded from totals.',
    'Verify inventory, reductions, extraordinary items and all supplementary disclosures before filing.',
  ];
  return 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + rows.join('\r\n'));
}

/** @param {Report['rows']} rows */
function details(rows) {
  return html`<div class="table-wrap"><table class="data-table">
    <thead><tr><th>Line</th><th>ReAI</th><th>Subaccount</th><th class="num">NOK</th></tr></thead>
    <tbody>${rows.map(r => html`<tr><td>${r.line}</td><td>${r.number}</td><td>${r.name || 'Parent'}</td><td class="num">${amount(r.value)}</td></tr>`)}</tbody>
  </table></div>`;
}

/** @param {Report} report @param {string} company @param {number} [tenant] */
function showReport(report, company, tenant) {
  return page('DMP worksheet', html`
    ${!report.rows.length && reaiCallout({ tone: 'warn', body: 'No ledger activity or stock balances found for 2026. Check the company and period.' })}
    ${reaiCard({ title: 'Mapped figures', eyebrow: '1 JAN – 31 DEC 2026 · NOK', badge: reaiBadge(report.review.length ? { text: 'Unassigned balances', tone: 'warn' } : { text: 'Worksheet' }), body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Operating income', value: amount(report.income) })}
        ${reaiMetric({ label: 'Operating costs', value: amount(report.costs) })}
        ${reaiMetric({ label: 'Result · H', value: amount(report.profit) })}
      </div>
      <a class="button secondary" download="dmp-2026-worksheet.csv" href="${csv(report, company)}">Download worksheet (CSV)</a>` })}
    ${report.sources.length > 0 && reaiCard({ title: 'Assign balances', body: html`
      <p>Unassigned amounts are excluded. Debits are positive and credits negative. Assign each balance only if it belongs on one line. Split mixed balances in ReAI first.</p>
      <form class="stack-sm" action="${base}${tenant ? 'report' : 'sample'}" method="post">
        ${tenant && html`<input type="hidden" name="company" value="${tenant}">`}
        <input type="hidden" name="snapshot" value="${report.snapshot}">
        ${report.sources.map(r => html`<div class="field">
          <label for="line-${r.i}">${r.number} · ${r.name || 'Parent'} · NOK ${amount(r.value)}</label>
          <select style="max-width:100%" id="line-${r.i}" name="line-${r.i}">
            <option value="Review">Unassigned</option>
            ${report.targets.map(l => html`<option value="${l.code}"${r.selected === l.code ? html` selected` : ''}>${l.code} · ${l.title}</option>`)}
          </select>
        </div>`)}
        <div><button type="submit" class="button secondary">Recalculate worksheet</button></div>
        <p class="muted-note">Recalculate before downloading. Assignments apply to this worksheet only and are recorded in the CSV. They do not change ReAI.</p>
      </form>` })}
    ${reaiCallout({ tone: 'warn', title: 'Reconcile before using these figures', body: html`
      Reconcile stock with the physical count. Exclude stock adjustments from purchases. Check discounts, manager pay, chain allocations and support. Review sales reductions (A.3) and extraordinary items (E) against the official form.
      Zero means no amount mapped. Complete pharmacy details, product splits, online sales and staffing separately. Obtain the required signatures.` })}
    ${reaiCard({ title: 'Accounting lines', body: html`
      <p>Check unrounded NOK first. Each line is rounded independently to thousands.</p>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Line</th><th>Item</th><th class="num">NOK</th><th class="num">NOK ’000</th></tr></thead>
        <tbody>${report.lines.map(l => html`<tr>
          <td>${l.code}</td><td>${l.subtotal ? html`<strong>${l.title}</strong>` : l.title}</td>
          <td class="num">${amount(l.value)}</td><td class="num">${thousands(l.value)}</td></tr>`)}</tbody>
      </table></div>` })}
    ${reaiCard({ title: 'Mapped sources', body: details(report.rows.filter(r => r.line !== 'Review')) })}
    ${tenant && html`<div class="inline-row"><a class="button primary" href="${base}certificate">Sign official PDF in browser</a>
      <a class="button secondary" href="${base}sign">Manage signatures in ReAI</a></div>`}
  `, company);
}

/** @param {FormData|null} form */
function sample(form) {
  const report = worksheet();
  /** @type {Record<string,number>} */
  const amounts = { '3040': -5928300, '3070': -3254600, '3080': 15200, '4010': 5213400, '4020': 813200, '4800': 14500 };
  report.include([
    { accountNumber: '1460', openingBalance: 910000, closingBalance: 955000, postings: [] },
    ...categories.flatMap(c => {
      const value = amounts[c.code];
      return value ? [{ accountNumber: c.accountNumber, openingBalance: 0, closingBalance: value,
        postings: [{ amount: value, generalSubsidiaryLedgerName: c.name }] }] : [];
    }),
    { accountNumber: '5000', openingBalance: 0, closingBalance: 1725000, postings: [{ amount: 1725000 }] },
    { accountNumber: '3000', openingBalance: 0, closingBalance: -2450, postings: [{ amount: -2450 }] },
  ]);
  return showReport(report.result(form), 'Sample pharmacy · Fictional figures');
}

/** @param {Request} request @param {import('../../lib/types.d.ts').Env} env */
export async function handle(request, env) {
  const path = new URL(request.url).pathname;
  const write = request.method === 'POST';
  if (write) {
    const rejected = requireSameOrigin(request);
    if (rejected) return rejected;
    if (!['setup', 'sign', 'report', 'sample'].some(route => path === base + route)) return errorResponse('Unknown action.', 404);
  } else if (!['GET', 'HEAD'].includes(request.method)) return errorResponse('Method not allowed.', 405);
  if (path === '/app/dmp') return Response.redirect(new URL(base, request.url), 301);
  if (path === base + 'sample') {
    try {
      return sample(write ? await request.formData() : null);
    } catch (error) {
      if (error instanceof HttpError) return errorResponse(error.message, error.status);
      throw error;
    }
  }
  if (path === base + 'certificate') return certificatePage();
  const session = await readSession(env, request);
  if (path === base) return home(session);
  const company = session?.tenants.find(t => t.id === session.tenantId);
  if (!write && !company && path === base + 'setup') return setup(null, []);
  if (!session || !company) return page('Connect a company', html`<a href="${base}">Connect to ReAI and select a company →</a>`);
  if (company.currencyCode !== 'NOK') return page('Choose a NOK company', 'The worksheet uses NOK amounts only.');
  const connection = { token: session.accessToken, tenantId: company.id };
  try {
    if (path === base + 'sign') return await signingPage(request, env, connection, company.companyName, page);
    const form = write ? await request.formData() : null;
    if (form && form.get('company') !== String(company.id)) return page('Company changed', 'Review the selected company and try again.');
    if (path === base + 'report') return showReport(await loadReport(env, connection, form), company.companyName, company.id);
    if (path !== base + 'setup') return errorResponse('Unknown page.', 404);
    /** @type {import('./report.js').Subaccount[]} */
    const existing = await reaiRequest(env, '/api/general-sub-accounts', connection);
    if (!form) return setup(company, existing);
    const codes = new Set(form.getAll('code'));
    for (const c of categories) {
      if (!codes.has(c.code) || existing.some(a => matches(c, a))) continue;
      await reaiRequest(env, '/api/general-sub-accounts', {
        ...connection, method: 'POST', body: { accountNumber: c.accountNumber, name: c.name },
      });
    }
    return Response.redirect(new URL(base + 'setup', request.url), 303);
  } catch (error) {
    if (path === base + 'sign') return page('Check the report', html`
      ${reaiCallout({ tone: 'warn', body: error instanceof HttpError ? error.message : 'Could not confirm the report status with ReAI.' })}
      <p>Check the saved report and signatures before trying again.</p>
      <a href="${base}sign">Check reports in ReAI →</a>`, company.companyName);
    return page('Check the connection', html`
      ${reaiCallout({ tone: 'warn', body: error instanceof HttpError ? error.message : 'Could not read the full response from ReAI.' })}
      ${path === base + 'report' && html`<a href="${base}report">Generate a fresh worksheet →</a>`}
      ${write && path === base + 'setup' && html`<a href="${base}setup">Check what was created before trying again →</a>`}`);
  }
}
