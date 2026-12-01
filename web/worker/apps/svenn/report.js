// @ts-check
import { parseCsv, parseDay } from '../../lib/csv.js';
import { HttpError } from '../../lib/http.js';

/** @typedef {{ date: string, employee: string, project: string, customer: string, seconds: number, notes: string[], amountMinor: number }} ReportDay */

/** @param {string} value */
export const nameKey = (value) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** @param {number} workedSeconds */
export const decimalHours = (workedSeconds) => Math.round(workedSeconds / 36) / 100;

/** @param {string} value */
function status(value) {
  if (/^(ja|yes|true|1|x|✓|✔|godkjent)$/.test(nameKey(value))) return true;
  if (/^(nei|no|false|0|ikke godkjent)$/.test(nameKey(value))) return false;
  return null;
}

/** @param {string} value */
function seconds(value) {
  const duration = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (duration) return Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3] ?? 0);
  if (!/^\d{1,2}(?:[.,]\d{1,4})?$/.test(value)) return 0;
  return Math.round(Number(value.replace(',', '.')) * 3600);
}

/** @param {string} value */
function minorUnits(value) {
  const amount = value.replace(/\s/g, '');
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(amount)) return 0;
  const minor = Math.round(Number(amount.replace(',', '.')) * 100);
  return Number.isSafeInteger(minor) ? minor : 0;
}

/** @param {string} text */
export function parseSvennReport(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n|\r/);
  const header = lines.slice(0, 20).findIndex((line) =>
    /(^|[,;])\s*"?dato"?\s*([,;]|$)/i.test(line) &&
    /(^|[,;])\s*"?ansatt"?\s*([,;]|$)/i.test(line));
  if (header < 0) throw new HttpError(400, 'The CSV needs a header with Dato, Ansatt, Godkjent and Totalt antall timer.');
  const { headers, rows } = parseCsv(lines.slice(header).join('\n'), { maxRows: 300 });
  const names = headers.map(nameKey);
  /** @param {...string} aliases */
  const column = (...aliases) => aliases.map((name) => names.indexOf(name)).find((index) => index >= 0) ?? -1;
  const dateIndex = column('dato');
  const employeeIndex = column('ansatt');
  const approvedIndex = column('godkjent');
  const hoursIndex = column('totalt antall timer', 'timer');
  const projectIndex = column('prosjekt');
  const customerIndex = column('kunde');
  const notesIndex = column('notater');
  const billedIndex = column('fakturert');
  const amountIndex = column('beløp eks. mva');
  if (approvedIndex < 0 || hoursIndex < 0 || new Set(names.filter(Boolean)).size !== names.filter(Boolean).length) {
    throw new HttpError(400, 'Use one Dato, Ansatt, Godkjent and Totalt antall timer column each.');
  }
  if (amountIndex >= 0 && (billedIndex < 0 || customerIndex < 0)) {
    throw new HttpError(400, 'Include Kunde and Fakturert when providing Beløp eks. mva.');
  }
  /** @type {Map<string, ReportDay>} */
  const days = new Map();
  let unapproved = 0;
  rows.forEach((row, index) => {
    /** @param {number} col */
    const get = (col) => row[col]?.trim() ?? '';
    const label = `CSV record ${index + 2}`;
    const rawDate = get(dateIndex);
    if (!rawDate && !get(employeeIndex) && !get(approvedIndex)) return;
    const employee = get(employeeIndex);
    const approved = status(get(approvedIndex));
    if (!employee || approved === null) {
      throw new HttpError(400, `${label} needs an employee and Ja or Nei in Godkjent.`);
    }
    const date = parseDay(rawDate.replace(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?: 00:00(?::00)?)?$/, (_, day, month, year) =>
      `${day.padStart(2, '0')}.${month.padStart(2, '0')}.${year}`));
    if (!approved) { unapproved++; return; }
    const workedSeconds = seconds(get(hoursIndex));
    if (!(workedSeconds > 0 && workedSeconds <= 24 * 3600)) {
      throw new HttpError(400, `${label} needs a positive worked duration of at most 24 hours.`);
    }
    const project = get(projectIndex);
    const customer = get(customerIndex);
    const note = get(notesIndex);
    const billed = status(get(billedIndex));
    const rawAmount = get(amountIndex);
    const amountMinor = rawAmount ? minorUnits(rawAmount) : 0;
    if (rawAmount && (!amountMinor || billed === null || !customer)) {
      throw new HttpError(400, `${label} needs a positive amount excluding VAT, a customer and Ja or Nei in Fakturert.`);
    }
    const key = JSON.stringify([date, nameKey(employee), nameKey(project)]);
    const day = days.get(key) ?? { date, employee, project, customer, seconds: 0, notes: [], amountMinor: 0 };
    if (nameKey(day.customer) !== nameKey(customer)) {
      throw new HttpError(400, `${label} has a different customer for the same employee, project and day.`);
    }
    day.seconds += workedSeconds;
    if (note) day.notes.push(note);
    if (billed === false) day.amountMinor += amountMinor;
    days.set(key, day);
  });
  /** @type {Map<string, number>} */
  const employeeTime = new Map();
  for (const { date, employee, seconds: workedSeconds, amountMinor } of days.values()) {
    const key = JSON.stringify([date, nameKey(employee)]);
    const total = (employeeTime.get(key) ?? 0) + workedSeconds;
    if (decimalHours(workedSeconds) < 0.01) throw new HttpError(400, 'Each daily total must round to at least 0.01 hours.');
    if (total > 24 * 3600 || !Number.isSafeInteger(amountMinor)) {
      throw new HttpError(400, 'Check the totals. One employee has more than 24 hours in a day, or an amount is too large.');
    }
    employeeTime.set(key, total);
  }
  return { days: [...days.values()], unapproved };
}
