// @ts-check
export {};

const invalid = 'Could not verify the invoice data. Enter totals from the monthly reports instead.';
const unsupported = 'Only full NOK payments, VAT-exempt treatment and goods with 25% VAT are supported. Check credits and adjustments in Physica.';

/** @param {unknown} value */
function minor(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d{1,10}(?:\.\d{1,2}0*)?$/.test(String(value))) throw new Error(unsupported);
  return Math.round(Number(value) * 100);
}

/** @param {unknown} value */
function monthOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T| |$)/.test(value)) throw new Error(invalid);
  const day = value.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) throw new Error(invalid);
  return day.slice(0, 7);
}

/** @param {string} token @param {number} page */
async function getPage(token, page) {
  try {
    const response = await fetch(`https://system.physica.no/api/v1/invoices?order_by_number=desc&page_size=100&page=${page}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'en' },
      credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
    });
    if (response.ok) return await response.json();
    if (response.status === 401 || response.status === 403) return { denied: true };
    if (response.status === 429) return { limited: true };
  } catch {
    // Neither the vendor response nor request details may appear in the page.
  }
  throw new Error('Could not reach Physica Web. Try again or enter report totals below.');
}

/** @param {string} token @param {string} month @param {HTMLElement} status */
async function readMonth(token, month, status) {
  const totals = { treatment: 0, goods: 0, cash: 0, electronic: 0 };
  const seen = new Set();
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    status.textContent = `Reading invoice page ${page}…`;
    const result = await getPage(token, page);
    if (result?.denied) throw new Error('Physica refused access. Check the token and invoices-read permission.');
    if (result?.limited) throw new Error('Physica rate limit reached. Wait a minute and try again.');
    const last = result?.meta?.last_page;
    if (!Number.isSafeInteger(last) || last < 1 || (page > 1 && pages !== last) || !Array.isArray(result.data) || !result.data.length) throw new Error(invalid);
    if (last > 40) throw new Error('More than 40 pages of invoices. Enter the monthly report totals below.');
    pages = last;
    for (const invoice of result.data) {
      if (invoice?.draft === true) continue;
      if (invoice?.draft !== false || typeof invoice.paid !== 'boolean' || !invoice.id || seen.has(invoice.id)) throw new Error(invalid);
      seen.add(invoice.id);
      const sold = monthOf(invoice.date) === month;
      // A payment can settle an invoice issued months earlier. Never stop at the first old page.
      const received = invoice.paid && monthOf(invoice.paid_date) === month;
      if (!sold && !received) continue;
      if (invoice.currency !== 'NOK' || invoice.credited) throw new Error(unsupported);
      const total = minor(invoice.total);
      if (sold) {
        if (!Array.isArray(invoice.lines) || !invoice.lines.length) throw new Error(invalid);
        let sum = 0;
        for (const line of invoice.lines) {
          const amount = minor(line?.total);
          if (line.vat === false) totals.treatment += amount;
          else if (line.vat === true && Number(line.vat_rate) === 25) totals.goods += amount;
          else throw new Error(unsupported);
          sum += amount;
        }
        if (sum !== total) throw new Error('Invoice lines differ from their totals. Check the Physica reports.');
      }
      if (received) {
        if (invoice.payment_type === 'cash') totals.cash += total;
        else if (['card', 'mobile_pay', 'transfer', 'health_insurance', 'swish'].includes(invoice.payment_type)) totals.electronic += total;
        else throw new Error(unsupported);
      }
    }
  }
  return totals;
}

const form = /** @type {HTMLFormElement} */ (document.querySelector('#physica-totals'));
const token = /** @type {HTMLInputElement} */ (document.querySelector('#physica-token'));
const button = /** @type {HTMLButtonElement} */ (document.querySelector('#physica-import'));
const month = /** @type {HTMLInputElement} */ (form.elements.namedItem('month'));
const status = /** @type {HTMLElement} */ (document.querySelector('#physica-status'));
const preview = /** @type {HTMLElement} */ (document.querySelector('#physica-preview'));
const source = /** @type {HTMLInputElement} */ (form.elements.namedItem('source'));
const reset = /** @type {HTMLButtonElement} */ (document.querySelector('#physica-reset'));
const amounts = form.querySelectorAll('input[inputmode="decimal"]');

function clearAmounts() {
  source.value = 'reports';
  reset.hidden = true;
  for (const field of amounts) {
    if (field instanceof HTMLInputElement) {
      field.value = '';
      field.readOnly = false;
    }
  }
  preview.replaceChildren();
  status.textContent = '';
}

reset.addEventListener('click', clearAmounts);
month.addEventListener('change', clearAmounts);
document.addEventListener('change', event => {
  if (event.target instanceof Element && event.target.id === 'reai-tenant-select') preview.replaceChildren();
});
form.addEventListener('input', () => {
  preview.replaceChildren();
  status.textContent = '';
});
button.addEventListener('click', async () => {
  if (!month.reportValidity() || !token.reportValidity()) return;
  button.disabled = true;
  const fields = /** @type {HTMLFieldSetElement} */ (form.querySelector('fieldset'));
  fields.disabled = true;
  clearAmounts();
  try {
    const pending = readMonth(token.value.trim(), month.value, status);
    token.value = '';
    const totals = await pending;
    for (const [key, amount] of Object.entries(totals)) {
      const field = /** @type {HTMLInputElement} */ (form.elements.namedItem(key));
      field.value = (amount / 100).toFixed(2);
      field.readOnly = true;
    }
    source.value = 'pilot';
    reset.hidden = false;
    status.textContent = 'Totals loaded for preview only. Compare each amount with the Physica test reports.';
  } catch (error) {
    status.textContent = error instanceof Error && error.constructor === Error ? error.message : invalid;
  } finally {
    button.disabled = false;
    fields.disabled = false;
  }
});
