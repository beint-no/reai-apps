import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvoice, fetchApi, importInvoice, lineVatCode } from '../worker/apps/odoo/index.js';

const odoo = { origin: 'https://example.odoo.com', database: 'test', companyId: 7, apiKey: 'fixture-key' };
const move = {
  id: 41, name: 'INV/2026/00041', move_type: 'out_invoice', company_id: [7, 'Test Company'],
  write_date: '2026-12-03 09:00:00', invoice_pdf_report_id: [42, 'original.pdf'],
  invoice_date: '2026-12-01', invoice_date_due: '2026-12-15', currency_id: [2, 'EUR'],
  commercial_partner_id: [13, 'Example Buyer'], amount_untaxed: 151.84, amount_tax: 37.96, amount_total: 189.80,
};
const line = {
  move_id: [41, move.name], name: 'Item', display_type: 'product', quantity: 123, discount: 0,
  price_unit: 1.2345, price_subtotal: 151.84, price_total: 189.80, tax_ids: [5],
};
const tax = { id: 5, name: 'VAT 25%', type_tax_use: 'sale', amount_type: 'percent', amount: 25, l10n_no_standard_code: '3' };
const partner = { id: 13, name: 'Example Buyer', country_code: 'NO', is_company: true };
const vatCodes = [{ code: '3', rate: 25, vatType: 'output_vat', reverseCharge: false }];
const pdf = { filename: 'original.pdf', contentBase64: 'JVBERi0xLjQKJSVFT0Y=' };

test('uses JSON-2 with an explicit invoice company and preserves Odoo posted amounts', async () => {
  const calls = [];
  const [invoice] = await fetchApi({ ...odoo, companyId: '7', baseUrl: odoo.origin, from: '2026-12-01', to: '2026-12-15' }, async (url, init) => {
    const payload = JSON.parse(init.body);
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.authorization, 'bearer fixture-key');
    assert.equal(init.headers['x-odoo-database'], 'test');
    assert.deepEqual(payload.context.allowed_company_ids, [7]);
    const [, model] = new URL(url).pathname.match(/^\/json\/2\/(.+)\/search_read$/);
    calls.push(model);
    if (model === 'account.move') {
      assert.ok(payload.domain.some((term) => JSON.stringify(term) === '["company_id","=",7]'));
      assert.ok(payload.domain.some((term) => JSON.stringify(term) === '["company_id.account_fiscal_country_id.code","=","NO"]'));
    }
    return Response.json({ 'account.move': [move], 'account.move.line': [line], 'res.partner': [partner], 'account.tax': [tax] }[model]);
  });
  assert.deepEqual(calls, ['account.move', 'account.move.line', 'res.partner', 'account.tax']);
  assert.equal(invoice.problem, '');
  assert.equal(invoice.company, 'Test Company');
  assert.equal(invoice.lines[0].quantity, 123);
  assert.equal(invoice.lines[0].unitPrice, 1.23);
  assert.equal(invoice.lines[0].netMinor, 15184);
  assert.equal(invoice.lines[0].vatMinor, 3796);
});

test('books the original PDF and signed credit-note snapshot without creating another order on retry', async (t) => {
  const inv = buildInvoice({ ...move, move_type: 'out_refund' }, [line], new Map([[5, tax]]), partner);
  const calls = [];
  let booked = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers['x-tenant-id'], '21');
    calls.push(url.pathname);
    if (url.pathname === '/api/orders') {
      assert.equal(init.method, 'GET');
      assert.equal(url.searchParams.get('externalReference'), 'odoo:test:41');
      return Response.json({ items: [{ id: 91, ...(booked ? { invoiceId: 74, invoiceNumber: move.name } : {}) }] });
    }
    if (url.pathname === '/api/vat-codes') return Response.json(vatCodes);
    assert.equal(url.pathname, '/api/invoices/import');
    const body = JSON.parse(init.body);
    assert.equal(body.orderId, 91);
    assert.equal(body.externalId, '41');
    assert.equal(body.accounting, 'book');
    assert.equal(body.dueDate, undefined);
    assert.deepEqual(body.originalPdf, pdf);
    assert.deepEqual(body.snapshotLines, [{
      orderId: 91, itemName: 'Item', quantity: 123, unitPrice: -1.23, vatCode: '3', accountNumber: '3000',
      netAmount: -151.84, taxAmount: -37.96,
    }]);
    booked = true;
    return Response.json({ id: 74, number: move.name }, { status: 201 });
  });
  let attachmentReads = 0;
  const readPdf = async (url, init) => {
    assert.match(url, /\/json\/2\/ir\.attachment\/search_read$/);
    const { domain } = JSON.parse(init.body);
    assert.deepEqual(domain.slice(0, 4), [
      ['id', '=', 42], ['res_model', '=', 'account.move'], ['res_id', '=', 41], ['res_field', '=', 'invoice_pdf_report_file'],
    ]);
    attachmentReads++;
    return Response.json([{ name: pdf.filename, raw: { content: pdf.contentBase64 } }]);
  };
  const auth = { token: 'test-access-token', tenantId: 21 };
  assert.equal((await importInvoice({}, auth, odoo, inv, readPdf)).status, 'imported');
  assert.equal((await importInvoice({}, auth, odoo, inv, readPdf)).status, 'duplicate');
  assert.equal(attachmentReads, 1);
  assert.deepEqual(calls, ['/api/orders', '/api/vat-codes', '/api/invoices/import', '/api/orders']);
});

test('blocks a missing original PDF before any ReAI write', async (t) => {
  const inv = buildInvoice(move, [line], new Map([[5, tax]]), partner);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method, 'GET');
    if (url.pathname === '/api/orders') return Response.json({ items: [] });
    assert.equal(url.pathname, '/api/vat-codes');
    return Response.json(vatCodes);
  });
  await assert.rejects(importInvoice({}, { token: 'test-access-token', tenantId: 21 }, odoo, inv, async () => Response.json([])), /original Odoo PDF/);
});

test('uses explicit zero-rated VAT treatment and rejects unknown codes', () => {
  const exportTax = { ...tax, amount: 0, l10n_no_standard_code: '52' };
  const zeroMove = { ...move, amount_tax: 0, amount_total: move.amount_untaxed };
  const zeroLine = { ...line, price_total: line.price_subtotal };
  const invoice = buildInvoice(zeroMove, [zeroLine], new Map([[5, exportTax]]), partner);
  assert.equal(invoice.problem, '');
  assert.equal(lineVatCode([{ code: '52', rate: 0, vatType: 'output_vat', reverseCharge: false }], invoice.lines[0]), '52');
  assert.match(buildInvoice(zeroMove, [zeroLine], new Map([[5, { ...exportTax, l10n_no_standard_code: '51' }]]), partner).problem, /Unsupported Norwegian VAT code/);
});
