// @ts-check
import { HttpError } from '../../lib/http.js';
import { reaiRequest } from '../../lib/reai.js';

/** @typedef {{accountNumber:string, name:string}} Subaccount */
/** @typedef {{amount:number, generalSubsidiaryLedgerName?:string|null}} Posting */
/** @typedef {{accountNumber:string, postings:Posting[], openingBalance:number, closingBalance:number}} Account */
/** @typedef {{token:string, tenantId:number}} Connection */

/** @param {string} accountNumber @param {string} code @param {string} title @param {string} line */
function category(accountNumber, code, title, line) {
  return { accountNumber, code, name: `DMP ${code} · ${title}`, line };
}

export const categories = [
  category('3000', '3010', 'Medicine outlets on credit', 'A.1 01'),
  category('3000', '3020', 'Hospitals on credit', 'A.1 02'),
  category('3000', '3030', 'Pharmacies and wholesalers on credit', 'A.1 04'),
  category('3000', '3040', 'Helfo reimbursements', 'A.1 03'),
  category('3000', '3050', 'Other credit sales', 'A.1 04'),
  category('3000', '3060', 'Medicine outlet parcels', 'A.1 04'),
  category('3000', '3070', 'Immediate payment', 'A.1 05'),
  category('3081', '3080', 'Sales discounts', 'A.1 06'),
  category('3081', '3090', 'Hospital discounts', 'A.1 06'),
  category('3100', '3100', 'VAT-free goods, net', 'A.2'),
  category('3400', '3420', 'Operating support', 'G'),
  category('3400', '3450', 'Other grants', 'A.4'),
  category('4300', '4010', 'Medicinal specialties', 'Purchases'),
  category('4300', '4020', 'Retail merchandise', 'Purchases'),
  category('4300', '4030', 'Preparations from wholesalers', 'Purchases'),
  category('4300', '4040', 'Preparations from manufacturing pharmacies', 'Purchases'),
  category('4000', '4050', 'Raw materials', 'Purchases'),
  category('4300', '4060', 'Herbal medicines', 'Purchases'),
  category('4600', '4070', 'Packaging', 'Purchases'),
  category('4060', '4110', 'Inbound freight', 'Purchases'),
  category('4300', '4800', 'Medicines retail levy', 'B.1 01'),
  category('5000', '5050', 'Medicine outlet manager wages', 'B.2'),
];

/** @param {Subaccount} a @param {Subaccount} b */
export function matches(a, b) {
  return a.accountNumber === b.accountNumber && a.name.toLowerCase() === b.name.toLowerCase();
}

/** @param {string} number @param {string} name */
function classify(number, name) {
  const mapped = categories.find(c => matches(c, { accountNumber: number, name }));
  if (mapped) return mapped.line;
  if (/^DMP\b/i.test(name)) return 'Review';
  if (number === '4071') return 'Purchases';
  if (['3600','3610','3620','3700','3900'].includes(number)) return 'A.4';
  if (number.startsWith('5') || ['6570','6705'].includes(number)) return 'B.2';
  if (['6010','6015','6017'].includes(number)) return 'B.3';
  if (number === '6020') return 'I';
  if (['6300','6320','6340','6390','6600'].includes(number)) return 'B.4';
  if (['6700','6860'].includes(number)) return 'Review';
  if (/^(6[4-9]|7)/.test(number)) return 'B.5';
  if (number.startsWith('80')) return 'D.1';
  if (number.startsWith('81')) return 'D.2';
  return 'Review';
}

/** @param {number} value */
function ore(value) {
  const result = Math.round(value * 100);
  if (!Number.isFinite(value) || !Number.isSafeInteger(result)) throw new Error('Invalid ledger amount.');
  return result;
}

/** @param {string} line */
function multiplier(line) {
  return line.startsWith('B') || ['Purchases', 'I', 'Review'].includes(line) ? 1 : -1;
}

export function worksheet() {
  /** @type {Map<string, {line:string, number:string, name:string, value:number, count:number}>} */
  const details = new Map();
  /** @param {string} line @param {string} number @param {string} name @param {number} value */
  function add(line, number, name, value) {
    const key = JSON.stringify([line, number, name]);
    const row = details.get(key) ?? { line, number, name, value: 0, count: 0 };
    row.value += value;
    row.count++;
    details.set(key, row);
  }

  /** @param {Account[]} accounts */
  function include(accounts) {
    for (const account of accounts) {
      const number = account.accountNumber;
      if (number.startsWith('14')) {
        add('Opening', number, 'Opening stock', ore(account.openingBalance));
        add('Closing', number, 'Closing stock', ore(account.closingBalance));
        continue;
      }
      for (const p of account.postings) {
        const name = p.generalSubsidiaryLedgerName ?? '';
        const line = classify(number, name);
        // Costs in B and I are positive. Discounts and finance costs reduce income.
        add(line, number, name, multiplier(line) * ore(p.amount));
      }
    }
  }

  /** @param {FormData|null} [form] */
  function result(form = null) {
    const original = [...details.values()];
    const rows = original.map((row, i) => {
      if (row.line !== 'Review' || !form) return row;
      const line = String(form.get('line-' + i) || 'Review');
      return { ...row, line, value: row.value * multiplier(line) };
    });
    const sources = original.map((row, i) => ({ ...row, i, selected: rows[i]?.line ?? row.line }))
      .filter(row => row.line === 'Review');
    if (form && form.get('snapshot') !== JSON.stringify(original)) {
      throw new HttpError(409, 'The ledger has changed. Generate a fresh worksheet before assigning balances.');
    }
    /** @param {string} line */
    const sum = line => rows.filter(r => r.line === line).reduce((total, r) => total + r.value, 0);
    /** @type {{code:string, title:string, value:number, subtotal:boolean}[]} */
    const lines = [];
    /** @param {string} code @param {string} title @param {number} [value] */
    function item(code, title, value) {
      const amount = value ?? sum(code);
      lines.push({ code, title, value: amount, subtotal: value !== undefined });
      return amount;
    }
    const sales = item('A.1 01', 'Medicine outlets') + item('A.1 02', 'Hospitals')
      + item('A.1 03', 'Helfo') + item('A.1 04', 'Other credit sales')
      + item('A.1 05', 'Immediate payment, including cards') + item('A.1 06', 'Discounts');
    const income = item('A.1', 'Taxable goods, net of VAT', sales) + item('A.2', 'VAT-free goods')
      + item('A.3', 'Sales reductions') + item('A.4', 'Other operating income');
    item('A', 'Operating income', income);
    const goods = item('Opening', 'Opening stock') + item('Purchases', 'Net purchases')
      - item('Closing', 'Closing stock') + item('B.1 01', 'Medicines retail levy');
    const costs = item('B.1', 'Cost of goods', goods) + item('B.2', 'Personnel')
      + item('B.3', 'Tangible depreciation') + item('B.4', 'Premises') + item('B.5', 'Other operating costs');
    item('B', 'Operating costs', costs);
    const operating = item('C', 'Operating result', income - costs);
    const finance = item('D.1', 'Financial income') + item('D.2', 'Financial expenses');
    const before = operating + item('D', 'Net finance', finance) + item('E', 'Net extraordinary items');
    const profit = item('F', 'Before operating support', before) + item('G', 'Operating support');
    item('H', 'Pharmacy result', profit);
    item('I', 'Intangible amortisation');
    const targets = lines.filter(l => !l.subtotal && !['Opening', 'Closing'].includes(l.code));
    if (sources.some(s => s.selected !== 'Review' && !targets.some(l => l.code === s.selected))) {
      throw new HttpError(400, 'Choose a valid accounting line.');
    }
    return { lines, rows, sources, targets, snapshot: JSON.stringify(original),
      review: rows.filter(r => r.line === 'Review'), income, costs, profit };
  }
  return { include, result };
}

/** @param {import('../../lib/types.d.ts').Env} env @param {Connection} connection @param {FormData|null} [form] */
export async function loadReport(env, connection, form = null) {
  const report = worksheet();
  /** @param {string} startDate @param {string} endDate @param {string} accountFrom @param {string} accountTo */
  async function read(startDate, endDate, accountFrom, accountTo) {
    /** @type {{accounts:Account[]}} */
    const ledger = await reaiRequest(env, '/api/ledger/general', {
      ...connection, query: { startDate, endDate, accountFrom, accountTo },
    });
    report.include(ledger.accounts);
  }
  await read('2026-01-01', '2026-12-31', '1400', '1461');
  // Bound memory on busy tills. Only period movements enter the P&L.
  for (const [i, days] of [31,28,31,30,31,30,31,31,30,31,30,31].entries()) {
    const month = '2026-' + String(i + 1).padStart(2, '0');
    await read(month + '-01', month + '-' + days, '3000', '8299');
  }
  return report.result(form);
}
