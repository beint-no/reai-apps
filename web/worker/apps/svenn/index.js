// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { decodeCsvBytes, parseDay } from '../../lib/csv.js';
import { html, htmlResponse } from '../../lib/html.js';
import { errorResponse, HttpError, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCard, reaiDropzone } from '../../lib/ui.js';
import { decimalHours, nameKey, parseSvennReport } from './report.js';
import { digest } from './timesheet-write.js';

const BASE = '/app/svenn';
const TITLE = 'Svenn Timesheet Import';
const DESCRIPTION = 'Review approved hours from a Svenn report and log them in ReAI.';
const ATTRIBUTION = 'ReAI developed this integration and is responsible for it. Svenn has not reviewed or quality-assured it.';
const SAMPLE = 'Dato;Ansatt;Prosjekt;Godkjent;Totalt antall timer;Notater;Kunde;Fakturert;Beløp eks. mva\n2026-11-26;Kari Nordmann;Kitchen renovation;Ja;7:30;Cabinet installation;Demo customer;Nei;5625,00\n2026-11-27;Kari Nordmann;Kitchen renovation;Ja;2,5;Finishing work;Demo customer;Nei;1875,00\n2026-11-28;Kari Nordmann;Kitchen renovation;Nei;2;Site visit;Demo customer;Nei;';

/** @typedef {import('../../lib/types.d.ts').Env} Env */
/** @typedef {import('../../lib/types.d.ts').SessionData} Session */
/** @typedef {{ id: number, name: string, archived?: boolean }} NamedRecord */
/** @typedef {{ id: number }} SavedOrder */

/** @param {NamedRecord[]} records */
function indexNames(records) {
  /** @type {Map<string, number | null>} */
  const result = new Map();
  for (const { id, name, archived } of records) {
    if (archived) continue;
    const key = nameKey(name);
    result.set(key, result.has(key) ? null : id);
  }
  return result;
}

/** @param {Env} env @param {Session} session @param {ReturnType<typeof parseSvennReport>} report */
async function matches(env, session, report) {
  const auth = { token: session.accessToken, tenantId: session.tenantId };
  const [employees, projects, customers] = await Promise.all([
    reaiRequest(env, '/api/employees', auth),
    report.days.some((row) => row.project) ? reaiAll(env, '/api/projects', { ...auth, query: { archived: 'false', hierarchy: 'all' } }) : [],
    report.days.some((row) => row.amountMinor) ? reaiAll(env, '/api/customers', { ...auth, query: { archived: 'false' } }).catch((error) => {
      if (error instanceof HttpError && error.status === 403) return null;
      throw error;
    }) : [],
  ]);
  return {
    employees: indexNames(/** @type {NamedRecord[]} */ (employees)),
    projects: indexNames(/** @type {NamedRecord[]} */ (projects)),
    customers: customers === null ? null : indexNames(/** @type {NamedRecord[]} */ (customers)),
  };
}

/** @param {ReturnType<typeof parseSvennReport>} report @param {Env} env @param {Session | null} session @param {boolean} sample */
async function renderReport(report, env, session, sample) {
  const lists = session ? await matches(env, session, report) : null;
  const rows = await Promise.all(report.days.map(async (row) => {
    const employeeId = lists?.employees.get(nameKey(row.employee));
    const projectId = lists?.projects.get(nameKey(row.project));
    const customerId = lists?.customers?.get(nameKey(row.customer));
    const customerAccessDenied = row.amountMinor > 0 && lists?.customers === null;
    const hours = decimalHours(row.seconds).toFixed(2);
    const reference = await digest([row.date, nameKey(row.employee), nameKey(row.project)]);
    const common = html`<input type="hidden" name="tenant" value="${session?.tenantId ?? ''}"><input type="hidden" name="reference" value="${reference}"><input type="hidden" name="date" value="${row.date}"><input type="hidden" name="projectId" value="${projectId ?? ''}">`;
    const canWrite = Boolean(employeeId && (!row.project || projectId));
    return html`<tr>
      <td>${row.date}</td><td>${row.employee}</td><td>${row.project || '—'}</td><td>${row.customer || '—'}</td>
      <td class="num">${hours}</td><td class="num">${row.amountMinor ? formatMinor(row.amountMinor) : '—'}</td>
      <td>${sample ? 'Sample only' : html`<div class="inline-row">
        <form hx-post="${BASE}/log-hours" hx-target="find output" hx-swap="innerHTML" hx-disabled-elt="find button">
          ${common}<input type="hidden" name="employeeId" value="${employeeId ?? ''}"><input type="hidden" name="seconds" value="${row.seconds}">
          <input type="hidden" name="note" value="${row.notes.join(' · ').slice(0, 900)}">
          <button type="submit" class="button primary" ${canWrite ? '' : 'disabled'}>Log hours</button><output aria-live="polite"></output>
        </form>
        ${row.amountMinor ? html`<form hx-post="${BASE}/stage-order" hx-target="find output" hx-swap="innerHTML" hx-disabled-elt="find button">
          ${common}<input type="hidden" name="customerId" value="${customerId ?? ''}"><input type="hidden" name="amountMinor" value="${row.amountMinor}">
          <input type="hidden" name="description" value="${[row.project, 'Svenn hours', row.date].filter(Boolean).join(' · ').slice(0, 255)}">
          <button type="submit" class="button secondary" ${customerId && (!row.project || projectId) ? '' : 'disabled'}>Stage draft order</button><output aria-live="polite"></output>
        </form>` : ''}
        ${!canWrite || (row.amountMinor && !customerId && !customerAccessDenied) ? html`<span class="muted-note">${session ? 'Check for one matching ReAI employee, project or customer name.' : 'Connect to ReAI and preview again to save entries.'}</span>` : ''}
        ${customerAccessDenied ? html`<span class="muted-note">Customer access in ReAI is required to stage a draft order.</span>` : ''}
      </div>`}</td>
    </tr>`;
  }));
  return reaiCard({
    title: sample ? 'Sample timesheet preview' : 'Review approved hours',
    body: html`<p>${report.days.length} daily ${report.days.length === 1 ? 'total' : 'totals'} · ${report.unapproved} unapproved ${report.unapproved === 1 ? 'entry' : 'entries'} skipped.</p>
      ${report.days.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Daily timesheet totals"><table class="data-table">
        <thead><tr><th>Date</th><th>Employee</th><th>Project</th><th>Customer</th><th class="num">Hours</th><th class="num">Excl. VAT</th><th>Actions</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : html`<p>There are no approved hours to import.</p>`}`,
  });
}

/** @param {FormData} form @param {string} field @param {boolean} [optional] */
function positiveInteger(form, field, optional = false) {
  const value = form.get(field);
  if (optional && value === '') return null;
  const result = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(result) || result <= 0) throw new HttpError(400, 'Preview the report again before saving.');
  return result;
}

/** @param {Request} request @param {Env} env */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (pathname === BASE) return Response.redirect(new URL(`${BASE}/`, request.url), 302);
    if (pathname === `${BASE}/template.csv`) {
      return new Response(SAMPLE, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="svenn-sample.csv"' } });
    }
    if (pathname !== `${BASE}/`) return errorResponse('Unknown Svenn page.', 404);
    const session = await readSession(env, request);
    const body = html`<section class="app-intro"><h1>${TITLE}</h1><p class="lead">${DESCRIPTION}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: 'reai-svenn-web', clientName: 'ReAI Svenn (Web)' })}
        ${reaiCard({ title: 'Preview a report', body: html`
          <p>Export a detailed timesheet report from Svenn to Excel, then save the sheet as CSV. Include <strong>Dato</strong>, <strong>Ansatt</strong>, <strong>Godkjent</strong> and <strong>Totalt antall timer</strong>. Include complete days for each employee.</p>
          <form class="stack" hx-post="${BASE}/preview" hx-encoding="multipart/form-data" hx-target="#svenn-preview" hx-disabled-elt="find button">
            ${reaiDropzone({ inputId: 'svenn-report', name: 'file', label: 'Choose a Svenn report', accept: '.csv,text/csv', hint: 'CSV saved from Excel, up to 300 detail rows.' })}
            <div class="inline-row">
              <button type="submit" class="button primary">Preview CSV</button>
              <button type="button" class="button secondary" hx-post="${BASE}/sample" hx-target="#svenn-preview">Try sample data</button>
              <a href="${BASE}/template.csv">Download sample CSV</a>
            </div>
          </form>` })}
        <div id="svenn-preview"></div>
        <p class="muted-note">${ATTRIBUTION}</p>
      </div>`;
    return htmlResponse(appShell({ title: TITLE, description: DESCRIPTION, activePath: BASE, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE}/sample`) return htmlResponse(await renderReport(parseSvennReport(SAMPLE), env, null, true));
  if (![ 'preview', 'log-hours', 'stage-order' ].some((action) => pathname === `${BASE}/${action}`)) {
    return errorResponse('Unknown Svenn action.', 404);
  }
  try {
    if (Number(request.headers.get('content-length')) > 1_050_000) throw new HttpError(400, 'Choose a CSV smaller than 1 MB.');
    const form = await request.formData();
    const session = await readSession(env, request);
    if (pathname === `${BASE}/preview`) {
      const file = form.get('file');
      if (!file || typeof file === 'string' || file.size === 0 || file.size > 1_000_000) throw new HttpError(400, 'Choose a CSV smaller than 1 MB.');
      const report = parseSvennReport(decodeCsvBytes(new Uint8Array(await file.arrayBuffer())));
      return htmlResponse(await renderReport(report, env, session?.tenantId ? session : null, false));
    }
    if (!session?.tenantId || positiveInteger(form, 'tenant') !== session.tenantId) {
      throw new HttpError(400, 'Connect to the ReAI company and preview the report again.');
    }
    const auth = { token: session.accessToken, tenantId: session.tenantId };
    const reference = String(form.get('reference') ?? '');
    if (!/^[0-9a-f]{64}$/.test(reference)) throw new HttpError(400, 'Preview the report again before saving.');
    const date = parseDay(String(form.get('date') ?? ''));
    const projectId = positiveInteger(form, 'projectId', true);
    if (pathname === `${BASE}/log-hours`) {
      const employeeId = positiveInteger(form, 'employeeId');
      const seconds = positiveInteger(form, 'seconds');
      const hours = decimalHours(seconds ?? 0);
      if (!employeeId || hours < 0.01 || hours > 24 || (seconds ?? 0) > 86_400) throw new HttpError(400, 'Check the employee and hours.');
      const entry = { employeeId, projectId, date, hours,
        comment: `[Svenn ${reference}] ${String(form.get('note') ?? '').slice(0, 900)}`.trim() };
      const writer = env.SVENN_TIMESHEET_WRITE.getByName(`${session.tenantId}:${reference}`);
      const result = await writer.log(auth, reference, entry);
      if (typeof result === 'object') throw new HttpError(result.status, result.error);
      if (result === 'changed') throw new HttpError(409, 'This Svenn day already has a different import. Review the existing entry in ReAI.');
      if (result === 'legacy') throw new HttpError(409, 'This day already has hours from the previous Svenn connector. Review the existing entry in ReAI.');
      if (result === 'pending') throw new HttpError(409, 'ReAI has not confirmed this entry. Check Timesheets before making another entry.');
      return htmlResponse(reaiBadge({ text: result === 'logged' ? 'Logged' : 'Already logged', tone: 'success' }));
    }
    const customerId = positiveInteger(form, 'customerId');
    const amountMinor = positiveInteger(form, 'amountMinor');
    const description = String(form.get('description') ?? '').trim().slice(0, 255);
    if (!customerId || !amountMinor || !description) throw new HttpError(400, 'Check the customer, description and amount.');
    const externalReference = `svenn-${reference}`;
    const lookup = async () => {
      const order = /** @type {{ items: SavedOrder[] }} */ (await reaiRequest(env, '/api/orders', {
        ...auth, query: { externalReference, status: 'all', pageSize: '1' },
      }));
      return order.items[0];
    };
    let existing = await lookup();
    let saved = existing;
    if (!saved) {
      try {
        saved = /** @type {SavedOrder} */ (await reaiRequest(env, '/api/orders', {
          ...auth, method: 'POST', body: { customerId, currencyCode: 'NOK', daysUntilDue: 14, issueDate: date, orderDate: date,
            ...(projectId ? { projectId } : {}), externalReference, sendEhf: false, orderLines: [{ itemName: description, quantity: 1, unitPrice: amountMinor / 100 }] },
        }));
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 409)) throw error;
        existing = await lookup();
        if (!existing) throw error;
        saved = existing;
      }
    }
    const url = `${reaiOrigin(env)}/order/${saved.id}?tenantId=${session.tenantId}`;
    return htmlResponse(html`<a href="${url}" target="_blank" rel="noopener">${existing ? 'Review existing order' : 'Open draft order'}</a>`);
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Unable to process the Svenn report.';
    return htmlResponse(html`<span class="muted-note" role="alert">${message}</span>`);
  }
}
