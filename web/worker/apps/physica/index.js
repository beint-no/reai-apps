// @ts-check
import { readSession, renderConnectPanel } from '../../lib/auth.js';
import { html, htmlResponse } from '../../lib/html.js';
import { HttpError, errorResponse, requireSameOrigin } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { formatMinor } from '../../lib/reconcile.js';
import { appShell, reaiBadge, reaiCallout, reaiCard, reaiMetric } from '../../lib/ui.js';

/** @typedef {import('../../lib/types.d.ts').Env} Env */
/** @typedef {import('../../lib/types.d.ts').SessionData} Session */
/** @typedef {{id: number, accountNumber: string, name: string}} SubAccount */

const path = '/app/physica';
const title = 'Physica Web monthly accounts';
const lead = 'Compare invoiced treatment and goods with payments received. Post a single monthly voucher to ReAI for review.';
const labels = {
  treatment: 'Treatment outside VAT',
  goods: 'Goods incl. 25% VAT',
  cash: 'Cash received',
  electronic: 'Other payments received',
};

function lastMonth() {
  const today = new Date();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

/** @param {Session | null} session */
function home(session) {
  const body = html`
    <section class="app-intro"><p class="eyebrow">Physiotherapy clinics · Norway</p><h1>${title}</h1><p class="lead">${lead}</p></section>
    <div class="stack" data-physica>
      ${reaiCard({
        title: 'Monthly totals in NOK',
        badge: reaiBadge({ text: 'Web only', tone: 'accent' }),
        body: html`
          <form id="physica-local" method="dialog"></form>
          <form id="physica-totals" hx-post="${path}/preview" hx-target="#physica-preview" hx-swap="innerHTML" method="post" autocomplete="off">
            <input type="hidden" name="source" value="reports">
            <fieldset class="stack-sm">
              <div class="inline-row">
                <div class="field"><label for="physica-month">Closed month</label><input type="month" name="month" id="physica-month" required max="${lastMonth()}" value="${lastMonth()}"></div>
                <button type="button" class="button secondary" hx-post="${path}/sample" hx-params="none" hx-target="#physica-preview" hx-swap="innerHTML">Try a sample</button>
              </div>
              <p class="muted-note">Use the turnover and payment reports in <strong>Settings → Reports</strong>. Count sales by invoice date and full payments by payment date, including payments for older invoices. Enter 0 where applicable.</p>
              <details>
                <summary>Fill from Physica Web API (pilot)</summary>
                <p class="muted-note">Use a test clinic with fictional data until API access is verified. Enable API under Apps and create a personal token with invoices-read only. Your browser reads invoice history directly from Physica. Only monthly totals go to ReAI.</p>
                <div class="inline-row">
                  <div class="field"><label for="physica-token">Personal access token</label><input type="password" id="physica-token" autocomplete="off" form="physica-local" required></div>
                  <button type="button" id="physica-import" class="button secondary">Fill monthly totals</button>
                </div>
                <p id="physica-status" class="muted-note"></p>
              </details>
              <div class="metric-grid">
                ${Object.entries(labels).map(([name, label]) => html`<div class="field"><label for="physica-${name}">${label}</label>
                  <input type="text" id="physica-${name}" name="${name}" inputmode="decimal" placeholder="0.00" maxlength="13" required></div>`)}
              </div>
              <div class="inline-row"><button type="submit" class="button primary">Preview voucher</button>
              <button type="button" class="button secondary" id="physica-reset" hidden>Clear pilot data</button>
              <a href="/en/web-apps/physica/">Setup and limitations</a></div>
            </fieldset>
          </form>`,
      })}
      ${renderConnectPanel(session, { clientId: 'reai-physica-web', clientName: 'ReAI Physica Web' })}
      <div id="physica-preview"></div>
    </div>
    <script type="module" src="/app/shared/physica/import.js"></script>`;
  return htmlResponse(appShell({ title, description: lead, activePath: `${path}/`, body }));
}

/** @param {FormData} form */
function readTotals(form) {
  const month = String(form.get('month'));
  if (!/^20\d{2}-(0[1-9]|1[012])$/.test(month) || month > lastMonth()) throw new HttpError(400, 'Choose a completed month.');
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  /** @param {keyof typeof labels} name */
  function amount(name) {
    const text = String(form.get(name)).trim().replace(',', '.');
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) throw new HttpError(400, `Check “${labels[name]}”. Enter a positive NOK amount or zero, with up to two decimal places.`);
    return Math.round(Number(text) * 100);
  }
  const treatment = amount('treatment');
  const goods = amount('goods');
  const cash = amount('cash');
  const electronic = amount('electronic');
  if (!(treatment + goods + cash + electronic)) throw new HttpError(400, 'No sales or payments to post.');
  const rows = [
    { label: labels.treatment, amount: treatment, debit: '1579', credit: '3220', vat: '6' },
    { label: labels.goods, amount: goods, debit: '1579', credit: '3000', vat: '3' },
    { label: labels.cash, amount: cash, debit: '1900', credit: '1579', vat: '0' },
    { label: labels.electronic, amount: electronic, debit: '1579', credit: '1579', vat: '0' },
  ].filter(row => row.amount > 0);
  return { month, date, treatment, goods, cash, electronic, rows };
}

/** @typedef {ReturnType<typeof readTotals>} Totals */

/** @param {Env} env @param {Session} session */
async function accounts(env, session) {
  const company = session.tenants.find(t => t.id === session.tenantId);
  if (!company || company.currencyCode !== 'NOK') throw new HttpError(400, 'Choose a NOK company first.');
  const subs = /** @type {SubAccount[]} */ (await reaiRequest(env, '/api/general-sub-accounts', {
    token: session.accessToken, tenantId: session.tenantId, query: { accountNumber: '1579' },
  }));
  return { company, subs: subs.filter(s => s.accountNumber === '1579') };
}

/** @param {Totals} totals @param {Awaited<ReturnType<typeof accounts>> | null} destination @param {boolean} sample */
function preview(totals, destination, sample) {
  const { month, treatment, goods, cash, electronic, rows } = totals;
  const sales = treatment + goods;
  const paid = cash + electronic;
  /** @param {string} name @param {string} label */
  const selector = (name, label) => html`<div class="field"><label for="physica-${name}">1579 · ${label}</label>
    <select name="${name}" id="physica-${name}" required><option value="">Select subaccount</option>
      ${destination?.subs.map(sub => html`<option value="${sub.id}">${sub.name}</option>`)}
    </select></div>`;
  return reaiCard({
    eyebrow: sample ? 'Sample · fictional amounts' : 'Voucher preview',
    title: `${month} · ${destination?.company.companyName ?? 'Physica Web'}`,
    body: html`
      <div class="metric-grid">
        ${reaiMetric({ label: 'Invoiced', value: formatMinor(sales) })}
        ${reaiMetric({ label: 'Payments received', value: formatMinor(paid) })}
        ${reaiMetric({ label: 'Change in receivables', value: formatMinor(sales - paid) })}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Posting</th><th>Debit</th><th>Credit</th><th>VAT code</th><th class="num">NOK</th></tr></thead>
        <tbody>${rows.map(row => html`<tr><td>${row.label}</td><td>${row.debit}${row.credit === '1579' && row.debit === '1579' ? ' · clearing' : ''}</td><td>${row.credit}${row.credit === '1579' ? ' · receivables' : ''}</td><td>${row.vat}</td><td class="num">${formatMinor(row.amount)}</td></tr>`)}</tbody>
      </table></div>
      <p class="muted-note">Check the change against opening and closing balances in Physica. Match non-cash payments to bank deposits through the clearing subaccount. Record any fees separately.</p>
      ${sample ? reaiCallout({ tone: 'info', body: 'Sample only. Use your own monthly report totals above to prepare a voucher.' })
        : !destination ? reaiCallout({ tone: 'info', body: 'Connect to ReAI, select a company and preview again to post.' })
        : destination.subs.length < (electronic ? 2 : 1) ? reaiCallout({ tone: 'warn', body: 'Set up separate 1579 subaccounts for Physica receivables and payment clearing in ReAI, then preview again.' })
        : html`<form method="post" class="stack-sm" hx-post="${path}/book" hx-target="this" hx-swap="outerHTML">
          <input type="hidden" name="company" value="${destination.company.id}">
          <input type="hidden" name="month" value="${month}">
          ${Object.entries({ treatment, goods, cash, electronic }).map(([key, amount]) => html`<input type="hidden" name="${key}" value="${(amount / 100).toFixed(2)}">`)}
          <div class="inline-row">${selector('receivable', 'Physica receivables')}${electronic ? selector('clearing', 'Payment clearing') : ''}</div>
          <label class="check-row"><input type="checkbox" name="confirm" required> I checked the reports, VAT treatment and company. This month has not been posted elsewhere.</label>
          <div><button type="submit" class="button primary">Post to ledger and flag for review</button></div>
        </form>`}
    `,
  });
}

/** @param {Env} env @param {Session} session @param {Totals} totals @param {FormData} form */
async function book(env, session, totals, form) {
  const { date, month, rows, electronic } = totals;
  if (form.get('confirm') !== 'on' || form.get('company') !== String(session.tenantId)) {
    throw new HttpError(400, 'Preview the month again and confirm the selected company.');
  }
  const { subs } = await accounts(env, session);
  const receivable = Number(form.get('receivable'));
  const clearing = Number(form.get('clearing'));
  if (!subs.some(s => s.id === receivable) || (electronic && (clearing === receivable || !subs.some(s => s.id === clearing)))) {
    throw new HttpError(400, 'Choose distinct 1579 subaccounts for receivables and payment clearing.');
  }
  const options = { token: session.accessToken, tenantId: session.tenantId };
  const codes = /** @type {{code: string, rate: number, vatType: string, reverseCharge: boolean, amountBasis: string}[]} */ (await reaiRequest(env, '/api/vat-codes', options));
  if ((totals.treatment && !codes.some(c => c.code === '6' && c.rate === 0 && c.vatType === 'outside_scope')) ||
      (totals.goods && !codes.some(c => c.code === '3' && c.rate === 25 && c.vatType === 'output_vat' && c.amountBasis === 'vat_inclusive' && !c.reverseCharge))) {
    throw new HttpError(400, 'The expected VAT codes are unavailable for this company.');
  }
  const marker = `Physica Web ${month}`;
  const existing = /** @type {import('../../lib/types.d.ts').VoucherSummary[]} */ (await reaiAll(env, '/api/vouchers', {
    ...options, query: { startDate: date, endDate: date, includeReversed: 'true' },
  }));
  const duplicate = existing.find(v => v.description === marker);
  if (duplicate) return reaiCallout({ tone: 'warn', body: html`This month already has <a href="${reaiOrigin(env)}/voucher/${duplicate.id}?tenantId=${session.tenantId}">voucher ${duplicate.number}</a>. Check it in ReAI before making corrections.` });
  const postings = rows.flatMap((row, index) => {
    const common = { postingDate: date, currencyCode: 'NOK', rowNumber: index + 1, description: `Physica Web · ${row.label}` };
    return [
      { ...common, accountNumber: row.debit, amount: row.amount / 100, vatCode: '0', ...(row.debit === '1579' ? { subAccountId: row.credit === '1579' ? clearing : receivable } : {}) },
      { ...common, accountNumber: row.credit, amount: -row.amount / 100, vatCode: row.vat, ...(row.credit === '1579' ? { subAccountId: receivable } : {}) },
    ];
  });
  const created = /** @type {{webUrl: string, number: string}} */ (await reaiRequest(env, '/api/manual-vouchers', {
    token: session.accessToken, tenantId: session.tenantId, method: 'POST',
    body: { date, description: marker, reviewReason: 'Check Physica Web turnover, payments, VAT and receivables against the monthly reports.', postings },
  }));
  return reaiCallout({ tone: 'success', body: html`Posted <a href="${created.webUrl}">voucher ${created.number}</a> for review. Keep patient details out of any attachments.` });
}

/** @param {Request} request @param {Env} env */
export async function handle(request, env) {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (pathname === path) return Response.redirect(new URL(`${path}/`, request.url), 301);
    if (pathname === `${path}/`) return home(await readSession(env, request));
    return errorResponse('Unknown route.', 404);
  }
  if (request.method !== 'POST') return errorResponse('Method not allowed.', 405);
  const rejected = requireSameOrigin(request);
  if (rejected) return rejected;
  try {
    if (pathname === `${path}/sample`) {
      const sample = new FormData();
      for (const [key, value] of Object.entries({ month: lastMonth(), treatment: '48350', goods: '1875', cash: '850', electronic: '46110' })) sample.set(key, value);
      return htmlResponse(preview(readTotals(sample), null, true));
    }
    const form = await request.formData();
    const totals = readTotals(form);
    if (form.get('source') === 'pilot') return htmlResponse(preview(totals, null, true));
    const session = await readSession(env, request);
    if (pathname === `${path}/preview`) {
      const destination = session?.tenantId ? await accounts(env, session) : null;
      return htmlResponse(preview(totals, destination, false));
    }
    if (pathname === `${path}/book`) {
      if (!session?.tenantId) throw new HttpError(401, 'Connect to ReAI and select a company first.');
      return htmlResponse(await book(env, session, totals, form));
    }
    return errorResponse('Unknown route.', 404);
  } catch (error) {
    return htmlResponse(reaiCallout({ tone: 'danger', body: error instanceof HttpError ? error.message : 'Could not complete the request. Check ReAI before trying again.' }));
  }
}
