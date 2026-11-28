// @ts-check
import { fetchJson, isoDate, num, renderApiFetchCard } from '../../lib/api-http.js';
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/** @typedef {{ id: string, date: string, hours: number, person: string, project: string, comment: string }} HoursRow */
/** @typedef {{ id: number, name: string }} SimpleOpt */
/** @typedef {{ itemName: string, quantity: number, unitPrice: number }} BasisLine */
/** @typedef {{ id: number, ref: string, title: string, invoiceRef: string, date: string, customerNumber: string, customerName: string, sent: boolean, lines: BasisLine[], linesMinor: number, totalMinor: number, warning: string | null, problem: string | null }} InvoiceBasis */
/** @typedef {{ id: number, name: string | null, number?: string | null }} ReaiCustomer */

const SLUG = 'smartdok';
const BRAND = 'SmartDok';
const BASE_PATH = '/app/smartdok';
const TITLE = 'SmartDok Hours Sync';
const EYEBROW = 'CONSTRUCTION · HOURS';
const LEAD = 'Fetch attested work hours from the SmartDok API and post them to ReAI Timesheets, and stage SmartDok invoice bases as ReAI orders.';
const API_HINT = 'Generate an API access token in SmartDok under Company settings → API administration (needs API access on your SmartDok plan and an administrator).';
const API = 'https://api.smartdok.no';
/** /WorkHours allows at most 93 days between fromDate and toDate; toDate is sent as the end of that day. */
const MAX_DAYS = 93;
/** Invoice bases listed per fetch. */
const MAX_BASES = 60;

/** @type {import('../../lib/api-http.js').ApiFieldSpec[]} */
const API_FIELDS = [
  { name: 'apiToken', label: 'SmartDok API access token', type: 'password' },
  { name: 'person', label: 'SmartDok employee name or number (optional)', required: false, placeholder: 'All employees' },
  { name: 'fromDate', label: 'From date', type: 'date', defaultValue: '$MONTH_START' },
  { name: 'toDate', label: 'To date', type: 'date', defaultValue: '$TODAY' },
];

/** @type {HoursRow[]} */
const SAMPLE_ROWS = [
  { id: '90001', date: '2026-10-14', hours: 7.5, person: 'Ola Hansen', project: '1042 Bane Nord · Etappe 2', comment: 'Grunnarbeid' },
  { id: '90002', date: '2026-10-15', hours: 8, person: 'Ola Hansen', project: '1042 Bane Nord · Etappe 2', comment: 'Rørlegging og inspeksjon' },
];

/** @param {string} from @param {string} to */
function assertRange(from, to) {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!(days >= 0)) throw new HttpError(400, 'The to date must be on or after the from date.');
  if (days + 1 > MAX_DAYS) throw new HttpError(400, `Choose a period of at most ${MAX_DAYS} days.`);
}

/**
 * Exchanges the API access token for a session token (POST /Authorize/ApiToken returns it as a bare JSON string).
 * @param {string} apiToken
 * @param {import('../../lib/api-http.js').FetchLike} fetchImpl
 */
async function smartdokHeaders(apiToken, fetchImpl) {
  const session = await fetchJson(`${API}/Authorize/ApiToken`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ Token: apiToken }),
  }, BRAND, fetchImpl);
  const bearer = typeof session === 'string' ? session.trim() : '';
  if (!bearer) throw new HttpError(400, 'SmartDok did not return a session token. Check the API access token.');
  return { authorization: `Bearer ${bearer}`, accept: 'application/json' };
}

/**
 * Fetches attested work hours from the SmartDok API.
 * Docs: https://api.smartdok.no/api-docs/ (spec https://api.smartdok.no/docs/v1): POST /Authorize/ApiToken with
 * { Token } returns the session token used as Bearer; GET /Users (Items with Id, Name, EmployeeNo); GET /WorkHours
 * with fromDate, toDate (at most 93 days), onlyAttested, includeExported and absence=false returns all matching Items of
 * WorkHourOutput (WorkHourID, UserID, EmployeeNo, Date, NetHours, OrdinaryHours, WageName, ProjectNumber, ProjectName,
 * SubProjectName, Comment) in one response. /WorkHours/v2 is paged but returns only ids and clock times, so v1 is used.
 * @param {Record<string, string>} creds
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<HoursRow[]>}
 */
export async function fetchApi(creds, fetchImpl = fetch) {
  const apiToken = (creds.apiToken ?? '').trim();
  if (!apiToken) throw new HttpError(400, 'Enter the SmartDok API access token.');
  const from = isoDate(creds.fromDate);
  const to = isoDate(creds.toDate);
  assertRange(from, to);
  const headers = await smartdokHeaders(apiToken, fetchImpl);

  const query = new URLSearchParams({ fromDate: from, toDate: `${to}T23:59:59`, onlyAttested: 'true', includeExported: 'true', absence: 'false' });
  const [users, data] = await Promise.all([
    fetchJson(`${API}/Users?${new URLSearchParams({ all: 'true' })}`, { headers }, BRAND, fetchImpl),
    fetchJson(`${API}/WorkHours?${query}`, { headers }, BRAND, fetchImpl),
  ]);
  /** @type {Map<string, { name: string, no: string }>} */ const byId = new Map();
  for (const u of Array.isArray(users?.Items) ? users.Items : []) byId.set(String(u.Id), { name: String(u.Name ?? '').trim(), no: String(u.EmployeeNo ?? '').trim() });
  /** @type {any[]} */ const items = Array.isArray(data?.Items) ? data.Items : [];
  const wanted = (creds.person ?? '').trim().toLowerCase();
  const rows = items
    .filter((w) => !w.WageAddition && !w.UnitAddition && !w.Diet && !w.MachineHourId)
    .map((w) => {
      const user = byId.get(String(w.UserID));
      const no = String(w.EmployeeNo ?? user?.no ?? '').trim();
      const project = [[w.ProjectNumber, w.ProjectName].filter(Boolean).join(' '), w.SubProjectName].filter(Boolean).join(' · ');
      const hours = w.NetHours != null ? num(w.NetHours) : num(w.OrdinaryHours);
      return {
        id: String(w.WorkHourID ?? ''),
        date: isoDate(w.Date, ''),
        hours: Number(hours.toFixed(2)),
        person: user?.name || no || '—',
        no,
        project: project || '—',
        comment: [w.WageName, w.Comment].map((x) => String(x ?? '').trim()).filter(Boolean).join(' · ') || 'SmartDok hours',
      };
    })
    .filter((r) => r.date && r.hours >= 0.01 && r.hours <= 24 && (!wanted || r.person.toLowerCase().includes(wanted) || r.no.toLowerCase() === wanted))
    .map((r) => ({ id: r.id, date: r.date, hours: r.hours, person: r.person, project: r.project, comment: r.comment }));
  if (rows.length === 0) throw new HttpError(400, `SmartDok has no attested hours from ${from} to ${to}${wanted ? ` for "${creds.person}"` : ''}.`);
  return rows;
}

/**
 * Fetches SmartDok invoice bases (fakturagrunnlag) for a period.
 * Docs: https://api.smartdok.no/docs/v1, tag Invoices: GET /Invoices with fromDate ("First day of period"), toDate
 * ("Last day of period") and summaryByUnitPrice ("Split summary rows by unit price") returns InvoiceOutput items with
 * Id, SerialNumber, Title, InvoiceRef, DateFrom, DateTo, IsDraft, Sent, Credited, CustomerNumber, CustomerName,
 * Discount, Surcharge, TotalPrice, InvoiceSummary (Name, UnitType, Quantity, Price "Row total", UnitPrice "Price per
 * unit") and InvoiceLines (LineText, Quantity, Price, Sum, Project). No paging is documented. 2 subrequests.
 * @param {Record<string, string>} creds `apiToken`, `fromDate`, `toDate`
 * @param {import('../../lib/api-http.js').FetchLike} [fetchImpl]
 * @returns {Promise<InvoiceBasis[]>}
 */
export async function fetchInvoiceBases(creds, fetchImpl = fetch) {
  const apiToken = (creds.apiToken ?? '').trim();
  if (!apiToken) throw new HttpError(400, 'Enter the SmartDok API access token.');
  const from = isoDate(creds.fromDate);
  const to = isoDate(creds.toDate);
  if (to < from) throw new HttpError(400, 'The to date must be on or after the from date.');
  const headers = await smartdokHeaders(apiToken, fetchImpl);
  const query = new URLSearchParams({ fromDate: from, toDate: `${to}T23:59:59`, summaryByUnitPrice: 'true' });
  const data = await fetchJson(`${API}/Invoices?${query}`, { headers }, BRAND, fetchImpl);
  const items = Array.isArray(data) ? data : [];
  if (items.length === 0) throw new HttpError(400, `SmartDok has no invoice bases from ${from} to ${to}.`);
  if (items.length > MAX_BASES) throw new HttpError(400, `SmartDok has ${items.length} invoice bases in this period. Choose a shorter period (at most ${MAX_BASES}).`);
  return items.map(mapInvoiceBasis);
}

/**
 * Turns one SmartDok invoice basis into ReAI order lines (prices excluding VAT, as SmartDok calculates them).
 * Summary rows are used; detail lines only when there is no summary. A row whose quantity times unit price is not its
 * total becomes one line with the total.
 * @param {any} inv
 * @returns {InvoiceBasis}
 */
export function mapInvoiceBasis(inv) {
  /** @type {BasisLine[]} */ const lines = [];
  let linesMinor = 0;
  /** @param {string} name @param {unknown} qty @param {unknown} unit @param {unknown} total */
  const add = (name, qty, unit, total) => {
    const totalMinor = Math.round(num(total) * 100);
    if (totalMinor === 0) return;
    linesMinor += totalMinor;
    const q = num(qty);
    const u = Math.round(num(unit) * 100);
    if (q !== 0 && u !== 0 && Math.abs(Math.round(q * u) - totalMinor) <= 1 && Math.abs(q * 100 - Math.round(q * 100)) < 1e-6) {
      lines.push({ itemName: name.slice(0, 200), quantity: q, unitPrice: u / 100 });
    } else {
      lines.push({ itemName: `${name}${q ? ` (${q})` : ''}`.slice(0, 200), quantity: 1, unitPrice: totalMinor / 100 });
    }
  };
  const summary = Array.isArray(inv?.InvoiceSummary) ? inv.InvoiceSummary : [];
  if (summary.length > 0) {
    for (const r of summary) {
      const name = [r?.Code, r?.Name].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ') || String(r?.InvoiceLineType ?? 'SmartDok');
      add(`${name}${r?.UnitType ? ` [${String(r.UnitType).trim()}]` : ''}`, r?.Quantity, r?.UnitPrice ?? (num(r?.Quantity) ? num(r?.Price) / num(r?.Quantity) : 0), r?.Price);
    }
  } else {
    for (const l of Array.isArray(inv?.InvoiceLines) ? inv.InvoiceLines : []) {
      const name = [l?.LineText, l?.Detail].map((x) => String(x ?? '').trim()).filter(Boolean).join(' · ') || String(l?.InvoiceLineType ?? 'SmartDok');
      add(name, l?.Quantity, l?.Price, l?.Sum);
    }
  }
  const totalMinor = Math.round(num(inv?.TotalPrice) * 100);
  const firstProject = (Array.isArray(inv?.InvoiceLines) ? /** @type {any[]} */ (inv.InvoiceLines) : []).map((l) => String(l?.Project ?? '').trim()).find(Boolean) ?? '';
  /** @type {string | null} */ let problem = null;
  if (inv?.IsDraft) problem = 'Still a draft in SmartDok.';
  else if (inv?.Credited) problem = 'Credited in SmartDok.';
  else if (lines.length === 0) problem = 'No priced lines.';
  const adjusted = num(inv?.Discount) !== 0 || num(inv?.Surcharge) !== 0;
  return {
    id: Number(inv?.Id ?? 0),
    ref: String(inv?.SerialNumber ?? '').trim() || String(inv?.Id ?? ''),
    title: String(inv?.Title ?? '').trim() || firstProject || 'SmartDok invoice basis',
    invoiceRef: String(inv?.InvoiceRef ?? '').trim(),
    date: isoDate(inv?.DateTo, '') || isoDate(inv?.Created, ''),
    customerNumber: String(inv?.CustomerNumber ?? '').trim(),
    customerName: String(inv?.CustomerName ?? '').trim(),
    sent: Boolean(inv?.Sent),
    lines,
    linesMinor,
    totalMinor,
    warning: adjusted || (totalMinor !== 0 && Math.abs(totalMinor - linesMinor) > 100) ? `SmartDok total ${formatMinor(totalMinor)}${adjusted ? ' with discount or surcharge' : ''}. Adjust the order in ReAI.` : null,
    problem,
  };
}

/** @type {InvoiceBasis[]} */
const SAMPLE_BASES = [
  { id: 5501, ref: '2026-118', title: '1042 Bane Nord · Etappe 2', invoiceRef: 'PO 7781', date: '2026-10-31', customerNumber: '10042', customerName: 'Bane Nord SF', sent: false, lines: [{ itemName: 'Timer fagarbeider [t]', quantity: 37.5, unitPrice: 850 }, { itemName: 'Gravemaskin 14 t [t]', quantity: 12, unitPrice: 1150 }, { itemName: 'Pukk 16-32 [tonn]', quantity: 20, unitPrice: 310 }], linesMinor: 4983500, totalMinor: 4983500, warning: null, problem: null },
];

/** @param {{ rows: Array<{ b: InvoiceBasis, customerId: number }>, isSample?: boolean }} state */
function renderBases(state) {
  const ready = state.rows.filter((r) => !r.b.problem);
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} INVOICE BASIS → REAI ORDERS`,
    title: `${state.rows.length} invoice bases`,
    badge: state.isSample ? reaiBadge({ text: 'Sample', tone: 'accent' }) : reaiBadge({ text: `${ready.length} ready`, tone: ready.length > 0 ? 'success' : 'warn' }),
    body: html`
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Basis</th><th>Date</th><th>Customer</th><th>Lines</th><th class="num">Ex. VAT</th><th>Action</th></tr></thead>
        <tbody>${state.rows.map(({ b, customerId }, idx) => html`<tr id="${SLUG}-b-${idx}">
          <td class="mono">${b.ref}</td><td class="mono">${b.date}</td>
          <td><strong>${b.customerName || '—'}</strong>${b.customerNumber ? html`<br><span class="muted-note">No. ${b.customerNumber}</span>` : ''}</td>
          <td>${b.title}<br><span class="muted-note">${b.lines.map((l) => l.itemName).join(', ')}</span>${b.warning ? html`<br>${reaiBadge({ text: b.warning, tone: 'warn' })}` : ''}</td>
          <td class="num">${formatMinor(b.linesMinor)}</td>
          <td>${b.problem
            ? reaiBadge({ text: b.problem, tone: 'warn' })
            : state.isSample
              ? html`<span class="muted-note">Sample only</span>`
              : customerId <= 0
                ? html`<span class="muted-note">No ReAI customer with this number or name. Choose a fallback customer.</span>`
                : html`<form hx-post="${BASE_PATH}/stage-basis" hx-target="#${SLUG}-b-${idx}" hx-swap="outerHTML"><input type="hidden" name="basisJson" value="${JSON.stringify(b)}"><input type="hidden" name="customerId" value="${customerId}"><button type="submit" class="button primary">Stage order</button></form>`}</td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Each invoice basis becomes a ReAI order with the SmartDok rows (hours, machine hours, goods and more, as set up in the SmartDok invoice settings) priced excluding VAT. ReAI uses the customer's VAT code. Invoice the order from ReAI when it is checked.</p>`,
  });
}

/** @param {HoursRow[]} rows @param {number} empId @param {number} projId @param {boolean} isSample */
function renderHours(rows, empId, projId, isSample) {
  const total = rows.reduce((s, r) => s + r.hours, 0);
  return reaiCard({
    eyebrow: `${BRAND.toUpperCase()} → REAI TIMESHEETS`,
    title: `${rows.length} entries (${total.toFixed(2)} h)`,
    badge: isSample ? reaiBadge({ text: 'Sample', tone: 'accent' }) : reaiBadge({ text: 'Ready', tone: 'success' }),
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Total hours', value: `${total.toFixed(2)} h` })}
        ${reaiMetric({ label: 'ReAI employee', value: empId > 0 ? `#${empId}` : 'Not chosen', detail: projId > 0 ? `Project #${projId}` : 'No project' })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Date</th><th>User</th><th>Project</th><th>Comment</th><th class="num">Hours</th><th>Action</th></tr></thead>
        <tbody>${rows.map((r, idx) => html`<tr id="${SLUG}-h-${idx}"><td class="mono">${r.date}</td><td>${r.person}</td><td>${r.project}</td><td>${r.comment}</td><td class="num">${r.hours.toFixed(2)}</td><td>${isSample || empId <= 0
          ? html`<span class="muted-note">${isSample ? 'Sample only' : 'Choose a ReAI employee above'}</span>`
          : html`<form hx-post="${BASE_PATH}/import" hx-target="#${SLUG}-h-${idx}" hx-swap="outerHTML"><input type="hidden" name="employeeId" value="${empId}"><input type="hidden" name="projectId" value="${projId}"><input type="hidden" name="date" value="${r.date}"><input type="hidden" name="hours" value="${r.hours.toFixed(2)}"><input type="hidden" name="comment" value="[${BRAND}${r.id ? ` #${r.id}` : ''}] ${r.project} · ${r.comment}"><button type="submit" class="button primary">Post to ReAI</button></form>`}</td></tr>`)}</tbody>
      </table></div>`,
  });
}

/** @param {SimpleOpt[]} employees @param {SimpleOpt[]} projects */
function reaiTargetFields(employees, projects) {
  return html`<div class="mapping-grid">
    <div class="field"><label for="${SLUG}-emp">ReAI employee</label><select id="${SLUG}-emp" name="employeeId"><option value="0">${employees.length > 0 ? 'Choose employee…' : 'Connect to ReAI first'}</option>${employees.map((e) => html`<option value="${e.id}">${e.name}</option>`)}</select></div>
    <div class="field"><label for="${SLUG}-proj">ReAI project (optional)</label><select id="${SLUG}-proj" name="projectId"><option value="0">No project</option>${projects.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></div>
  </div>`;
}

/**
 * Handles /app/smartdok/* routes.
 * @param {Request} request
 * @param {import('../../lib/types.d.ts').Env} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === BASE_PATH && (request.method === 'GET' || request.method === 'HEAD')) return Response.redirect(new URL(`${BASE_PATH}/`, request.url), 301);
  if (pathname === `${BASE_PATH}/` && (request.method === 'GET' || request.method === 'HEAD')) {
    const session = await readSession(env, request);
    /** @type {SimpleOpt[]} */ let employees = [];
    /** @type {SimpleOpt[]} */ let projects = [];
    /** @type {ReaiCustomer[]} */ let customers = [];
    if (session && session.tenantId > 0) {
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const [e, p, c] = await Promise.all([
        reaiRequest(env, '/api/employees', auth).catch(() => []),
        reaiAll(env, '/api/projects', { ...auth, query: { archived: 'false' } }).catch(() => []),
        reaiAll(env, '/api/customers', { ...auth, query: { archived: 'false' }, maxPages: 5 }).catch(() => []),
      ]);
      employees = Array.isArray(e) ? /** @type {SimpleOpt[]} */ (e) : [];
      projects = /** @type {SimpleOpt[]} */ (p);
      customers = /** @type {ReaiCustomer[]} */ (c);
    }
    const today = new Date().toISOString().slice(0, 10);
    const body = html`
      <section class="app-intro"><p class="eyebrow">${EYEBROW}</p><h1>${TITLE}</h1><p class="lead">${LEAD}</p></section>
      <div class="stack">
        ${renderConnectPanel(session, { clientId: `reai-${SLUG}-web`, clientName: `ReAI ${BRAND} (Web)` })}
        ${renderApiFetchCard({ basePath: BASE_PATH, targetId: `${SLUG}-output`, brand: BRAND, hint: API_HINT, fields: API_FIELDS, extraFields: reaiTargetFields(employees, projects), sampleAction: true })}
        <div id="${SLUG}-output" class="stack"></div>
        ${reaiCard({
          eyebrow: 'INVOICE BASIS',
          title: 'Stage SmartDok invoice bases as ReAI orders',
          body: html`
            <p class="muted-note">Reads the invoice bases (fakturagrunnlag) in SmartDok for the period. Drafts and credited bases are listed but not offered. The token is used only for this request and is never stored.</p>
            <form class="stack" hx-post="${BASE_PATH}/fetch-bases" hx-target="#${SLUG}-bases" hx-swap="innerHTML">
              <div class="mapping-grid">
                <div class="field"><label for="${SLUG}-b-token">SmartDok API access token</label><input id="${SLUG}-b-token" name="apiToken" type="password" autocomplete="off" required></div>
                <div class="field"><label for="${SLUG}-b-from">From date</label><input id="${SLUG}-b-from" name="fromDate" type="date" value="${today.slice(0, 7)}-01" required></div>
                <div class="field"><label for="${SLUG}-b-to">To date</label><input id="${SLUG}-b-to" name="toDate" type="date" value="${today}" required></div>
                <div class="field"><label for="${SLUG}-b-cust">Fallback ReAI customer</label><select id="${SLUG}-b-cust" name="defaultCustomerId"><option value="0">${customers.length > 0 ? 'Match by number or name' : 'Connect to ReAI first'}</option>${customers.slice(0, 500).map((c) => html`<option value="${c.id}">${c.name ?? `#${c.id}`}</option>`)}</select></div>
              </div>
              <div class="inline-row">
                <button type="submit" class="button primary">Fetch invoice bases</button>
                <button type="button" class="button secondary" hx-post="${BASE_PATH}/sample-bases" hx-target="#${SLUG}-bases" hx-swap="innerHTML">Load sample invoice basis</button>
              </div>
            </form>`,
        })}
        <div id="${SLUG}-bases" class="stack"></div>
      </div>
    `;
    return htmlResponse(appShell({ title: TITLE, description: LEAD, activePath: `${BASE_PATH}/`, body }));
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (pathname === `${BASE_PATH}/sample`) return htmlResponse(renderHours(SAMPLE_ROWS, 1, 0, true));
  if (pathname === `${BASE_PATH}/sample-bases`) return htmlResponse(renderBases({ rows: SAMPLE_BASES.map((b) => ({ b, customerId: 1 })), isSample: true }));
  try {
    const form = await request.formData();
    if (pathname === `${BASE_PATH}/fetch-bases`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const [bases, custsRaw] = await Promise.all([
        fetchInvoiceBases({ apiToken: String(form.get('apiToken') ?? ''), fromDate: String(form.get('fromDate') ?? ''), toDate: String(form.get('toDate') ?? '') }),
        reaiAll(env, '/api/customers', { ...auth, query: { archived: 'false' }, maxPages: 5 }),
      ]);
      const custs = /** @type {ReaiCustomer[]} */ (custsRaw);
      const fallback = Number(form.get('defaultCustomerId') ?? '0');
      return htmlResponse(renderBases({
        rows: bases.map((b) => ({
          b,
          customerId: (b.customerNumber && custs.find((c) => String(c.number ?? '').trim() === b.customerNumber)?.id)
            || (b.customerName && custs.find((c) => String(c.name ?? '').trim().toLowerCase() === b.customerName.toLowerCase())?.id)
            || (fallback > 0 ? fallback : 0),
        })),
      }));
    }
    if (pathname === `${BASE_PATH}/stage-basis`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const b = /** @type {InvoiceBasis} */ (JSON.parse(String(form.get('basisJson') ?? '{}')));
      const customerId = Number(form.get('customerId') ?? '0');
      const linesOk = Array.isArray(b.lines) && b.lines.length > 0 && b.lines.every((l) => typeof l.itemName === 'string' && Number.isFinite(l.quantity) && l.quantity !== 0 && Number.isFinite(l.unitPrice) && l.unitPrice !== 0);
      if (!(b.id > 0) || customerId <= 0 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(b.date)) || !linesOk || b.problem) throw new HttpError(400, 'Fetch the SmartDok invoice bases again.');
      const externalReference = `smartdok-invoice-${b.id}`;
      const cells = html`<td class="mono">${b.ref}</td><td class="mono">${b.date}</td><td>${b.customerName}</td><td>${b.title}</td><td class="num">${formatMinor(b.linesMinor)}</td>`;
      const existing = /** @type {{ items?: Array<{ id: number | null }> }} */ (await reaiRequest(env, '/api/orders', { ...auth, query: { externalReference, status: 'all', pageSize: '1' } }));
      const dup = existing.items?.find((x) => x.id);
      if (dup) return htmlResponse(html`<tr>${cells}<td>${reaiBadge({ text: 'Already in ReAI', tone: 'warn' })} <a href="${reaiOrigin(env)}/order/${dup.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Order #${dup.id} ↗</a></td></tr>`);
      const created = /** @type {{ id: number }} */ (await reaiRequest(env, '/api/orders', {
        ...auth,
        method: 'POST',
        body: {
          customerId,
          currencyCode: 'NOK',
          daysUntilDue: 14,
          issueDate: b.date,
          orderDate: b.date,
          externalReference,
          comment: [`SmartDok invoice basis ${b.ref}`, b.title, b.invoiceRef].filter(Boolean).join(' · ').slice(0, 500),
          orderLines: b.lines.map((l) => ({ itemName: l.itemName.slice(0, 200), quantity: Number(l.quantity), unitPrice: Number(Number(l.unitPrice).toFixed(2)) })),
        },
      }));
      return htmlResponse(html`<tr>${cells}<td><a href="${reaiOrigin(env)}/order/${created.id}?tenantId=${session.tenantId}" target="_blank" rel="noopener">Order #${created.id} ↗</a></td></tr>`);
    }
    if (pathname === `${BASE_PATH}/fetch-api`) {
      /** @type {Record<string, string>} */ const creds = {};
      for (const [k, v] of form.entries()) creds[k] = String(v);
      return htmlResponse(renderHours(await fetchApi(creds), Number(creds.employeeId ?? '0'), Number(creds.projectId ?? '0'), false));
    }
    if (pathname === `${BASE_PATH}/import`) {
      const session = await readSession(env, request);
      if (!session || session.tenantId <= 0) throw new HttpError(401, 'Connect to ReAI and choose a company above first.');
      const employeeId = Number(form.get('employeeId') ?? '0');
      const projectId = Number(form.get('projectId') ?? '0');
      const date = String(form.get('date') ?? '').trim();
      const hours = Number(form.get('hours') ?? '0');
      const comment = String(form.get('comment') ?? BRAND).trim().slice(0, 1000);
      if (!(employeeId > 0) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || !(hours >= 0.01 && hours <= 24)) throw new HttpError(400, 'A ReAI employee, a date and 0.01 to 24 hours are required.');
      const auth = { token: session.accessToken, tenantId: session.tenantId };
      const tag = /^\[SmartDok #[0-9]+\]/.exec(comment)?.[0];
      const existing = tag
        ? /** @type {Array<{ id: number | null, comment?: string | null }>} */ (await reaiRequest(env, '/api/timesheets', { ...auth, query: { employeeId: String(employeeId), startDate: date, endDate: date } })).find((t) => typeof t.comment === 'string' && t.comment.startsWith(tag))
        : undefined;
      const created = existing ?? /** @type {{ id: number }} */ (await reaiRequest(env, '/api/timesheets', { ...auth, method: 'POST', body: { employeeId, date, hours: Number(hours.toFixed(2)), ...(projectId > 0 ? { projectId } : {}), comment } }));
      return htmlResponse(html`<tr><td class="mono">${date}</td><td>—</td><td>${projectId > 0 ? `Project #${projectId}` : '—'}</td><td>${comment}</td><td class="num">${hours.toFixed(2)}</td><td>${reaiBadge({ text: existing ? `Already logged #${existing.id}` : `Logged #${created.id}`, tone: 'success' })}</td></tr>`);
    }
  } catch (err) {
    return htmlResponse(reaiCallout({ tone: 'danger', title: `${BRAND} error`, body: err instanceof Error ? err.message : 'Failed.' }));
  }
  return errorResponse('Unknown route.', 404);
}
