import assert from 'node:assert/strict';
import test from 'node:test';
import {
  companyOrgScope,
  fetchVippsPayouts,
  handle,
  ledgerBelongsToCompany,
  matchDefaultBankId,
  normalizeSalesUnitQueries,
  vippsSettlements,
} from '../worker/apps/vipps/index.js';

const CREDS = { clientId: 'partner-client-id', clientSecret: 'partner-client-secret' };

test('companyOrgScope normalizes Norwegian main and sub-entity org numbers and fails closed when missing', () => {
  const scope = companyOrgScope({
    company: {
      name: 'Acme AS',
      organizationNumber: 'NO 987 654 321 MVA',
      countryCode: 'NO',
      subEntities: [{ organizationNumber: '912345678', name: 'Acme Avdeling' }],
    },
    vatRegistered: true,
  });
  assert.equal(scope.countryCode, 'NO');
  assert.equal(scope.scheme, 'business:NO:ORG');
  assert.equal(scope.primaryOrgId, '987654321');
  assert.deepEqual([...scope.ids].sort(), ['912345678', '987654321']);

  assert.throws(
    () => companyOrgScope({ company: { name: 'Empty AS', organizationNumber: null, countryCode: 'NO' }, vatRegistered: false }),
    /organization number/i,
  );
  assert.throws(
    () => companyOrgScope({ company: { name: 'US Corp', organizationNumber: '123456789', countryCode: 'US' }, vatRegistered: false }),
    /Norwegian, Danish and Finnish/i,
  );
});

test('ledgerBelongsToCompany enforces strict organization ownership', () => {
  const scope = companyOrgScope({
    company: { name: 'Acme AS', organizationNumber: '987654321', countryCode: 'NO', subEntities: [{ organizationNumber: '912345678', name: 'Branch' }] },
    vatRegistered: true,
  });

  assert.equal(ledgerBelongsToCompany({
    ledgerId: '302321',
    owner: { scheme: 'business:NO:ORG', id: '987654321' },
    salesUnits: [{ name: 'Acme Shop', recipientHandle: 'NO:654321', businessIdentifier: { scheme: 'business:NO:ORG', id: '987654321' } }],
  }, scope), true);

  // Sub-entity match is allowed.
  assert.equal(ledgerBelongsToCompany({
    ledgerId: '302322',
    owner: { scheme: 'business:NO:ORG', id: '912345678' },
  }, scope), true);

  // Different organization is strictly rejected.
  assert.equal(ledgerBelongsToCompany({
    ledgerId: '999999',
    owner: { scheme: 'business:NO:ORG', id: '111222333' },
    salesUnits: [{ name: 'Other Corp', recipientHandle: 'NO:111111', businessIdentifier: { scheme: 'business:NO:ORG', id: '111222333' } }],
  }, scope), false);

  // Wrong scheme is rejected even with same digits.
  assert.equal(ledgerBelongsToCompany({
    ledgerId: '302323',
    owner: { scheme: 'business:DK:CVR', id: '987654321' },
  }, scope), false);

  // Missing owner and missing salesUnits fails closed.
  assert.equal(ledgerBelongsToCompany({ ledgerId: '302324' }, scope), false);
});

test('normalizeSalesUnitQueries handles bare numbers and explicit handles', () => {
  assert.deepEqual(normalizeSalesUnitQueries('', 'NO'), []);
  assert.deepEqual(normalizeSalesUnitQueries('654 321', 'NO'), ['NO:654321', 'api:654321']);
  assert.deepEqual(normalizeSalesUnitQueries('no:654321', 'NO'), ['NO:654321']);
  assert.deepEqual(normalizeSalesUnitQueries('API:123456', 'NO'), ['api:123456']);
  assert.throws(() => normalizeSalesUnitQueries('bad-handle!', 'NO'), /digits only/i);
});

test('matchDefaultBankId preselects unambiguous BBAN match', () => {
  const banks = [
    { id: 10, displayName: 'Drift', bban: '8601.11.17947', currencyCode: 'NOK', ledgerAccountNumber: '1920' },
    { id: 11, displayName: 'Skatt', bban: '8601.11.99999', currencyCode: 'NOK', ledgerAccountNumber: '1950' },
  ];
  assert.equal(matchDefaultBankId(banks, { ledgerId: '1', payoutBankAccount: { scheme: 'BBAN:NO', id: '86011117947' } }), 10);
  assert.equal(matchDefaultBankId(banks, { ledgerId: '1', payoutBankAccount: { scheme: 'BBAN:NO', id: '00000000000' } }), 0);
});

test('fetchVippsPayouts uses /miami/v1/token Basic auth without merchant headers and isolates tenants', async () => {
  const scope = companyOrgScope({
    company: { name: 'Acme AS', organizationNumber: '987654321', countryCode: 'NO' },
    vatRegistered: true,
  });

  /** @type {Array<{ url: string, method: string, headers: Record<string, string>, body?: string }>} */
  const calls = [];
  /** @type {typeof fetch} */
  const mockFetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({ url, method: init.method ?? 'GET', headers, body: typeof init.body === 'string' ? init.body : undefined });

    if (url === 'https://api.vipps.no/miami/v1/token') {
      assert.equal(headers.authorization, `Basic ${btoa(`${CREDS.clientId}:${CREDS.clientSecret}`)}`);
      assert.equal(init.body, 'grant_type=client_credentials');
      assert.equal(headers['ocp-apim-subscription-key'], undefined);
      assert.equal(headers['merchant-serial-number'], undefined);
      return new Response(JSON.stringify({ access_token: 'partner-jwt-123', token_type: 'Bearer', expires_in: 900 }), { status: 200 });
    }

    assert.equal(headers.authorization, 'Bearer partner-jwt-123');
    assert.equal(headers['ocp-apim-subscription-key'], undefined);
    assert.equal(headers['merchant-serial-number'], undefined);

    if (url.startsWith('https://api.vipps.no/settlement/v1/ledgers')) {
      return new Response(JSON.stringify({
        cursor: '',
        items: [
          {
            ledgerId: '999999',
            currency: 'NOK',
            owner: { scheme: 'business:NO:ORG', id: '111222333' },
            settlesForRecipientHandles: ['NO:111111'],
            salesUnits: [{ name: 'Other Merchant', recipientHandle: 'NO:111111', businessIdentifier: { scheme: 'business:NO:ORG', id: '111222333' } }],
          },
          {
            ledgerId: '302321',
            currency: 'NOK',
            payoutBankAccount: { scheme: 'BBAN:NO', id: '86011117947' },
            owner: { scheme: 'business:NO:ORG', id: '987654321' },
            settlesForRecipientHandles: ['NO:654321'],
            salesUnits: [{ name: 'Acme Cafe', recipientHandle: 'NO:654321', businessIdentifier: { scheme: 'business:NO:ORG', id: '987654321' } }],
          },
        ],
      }), { status: 200 });
    }

    if (url === 'https://api.vipps.no/report/v2/ledgers/302321/funds/dates/2026-10-01') {
      return new Response(JSON.stringify({
        hasMore: false,
        tryLater: false,
        items: [
          { entryType: 'capture', amount: 50000, balanceBefore: 0, balanceAfter: 50000, currency: 'NOK', ledgerDate: '2026-10-01', pspReference: 'cap-1', recipientHandle: 'NO:654321' },
          { entryType: 'fees-retained', amount: -875, balanceBefore: 50000, balanceAfter: 49125, currency: 'NOK', ledgerDate: '2026-10-01', pspReference: 'fee-1', recipientHandle: '' },
          { entryType: 'payout-scheduled', amount: -49125, balanceBefore: 49125, balanceAfter: 0, currency: 'NOK', ledgerDate: '2026-10-01', pspReference: '302321-2000101', reference: 'Utb. 2000101 Vippsnr 654321', recipientHandle: '' },
        ],
      }), { status: 200 });
    }

    if (url.startsWith('https://api.vipps.no/report/v2/ledgers/302321/funds/dates/')) {
      return new Response(JSON.stringify({ hasMore: false, tryLater: false, items: [] }), { status: 200 });
    }

    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  const result = await fetchVippsPayouts(
    CREDS,
    scope,
    {},
    '2026-10-01',
    '2026-10-03',
    mockFetch,
    Date.parse('2026-10-05T12:00:00Z'),
  );

  assert.equal(result.needsSelection, undefined);
  assert.equal(result.ledger?.ledgerId, '302321');
  assert.equal(result.payouts.length, 1);
  assert.equal(result.payouts[0]?.amountMinor, 49125);
  assert.equal(result.payouts[0]?.reference, 'Utb. 2000101 Vippsnr 654321');
  assert.equal(result.settlements.length, 1);
  assert.equal(result.settlements[0]?.id, '302321-2000101');
  assert.equal(result.settlements[0]?.diffMinor, 0);
  assert.equal(calls.some((c) => c.url.includes('/999999/')), false);

  // Attempting to request another company's ledgerId or handle must be rejected without touching its report endpoint.
  await assert.rejects(
    () => fetchVippsPayouts(CREDS, scope, { ledgerId: '999999', handle: 'NO:111111' }, '2026-10-01', '2026-10-03', mockFetch, Date.parse('2026-10-05T12:00:00Z')),
    /No authorized Vipps ledger found/i,
  );
  assert.equal(calls.some((c) => c.url.includes('/999999/')), false);
});

test('fetchVippsPayouts prompts for selection when company has multiple ledgers', async () => {
  const scope = companyOrgScope({
    company: { name: 'Multi AS', organizationNumber: '987654321', countryCode: 'NO' },
    vatRegistered: true,
  });

  /** @type {typeof fetch} */
  const mockFetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://api.vipps.no/miami/v1/token') {
      return new Response(JSON.stringify({ access_token: 'tok', expires_in: 900 }), { status: 200 });
    }
    if (url.startsWith('https://api.vipps.no/settlement/v1/ledgers')) {
      return new Response(JSON.stringify({
        cursor: '',
        items: [
          { ledgerId: '101', currency: 'NOK', owner: { scheme: 'business:NO:ORG', id: '987654321' }, salesUnits: [{ name: 'Webshop', recipientHandle: 'api:100001' }] },
          { ledgerId: '102', currency: 'NOK', owner: { scheme: 'business:NO:ORG', id: '987654321' }, salesUnits: [{ name: 'Counter', recipientHandle: 'NO:654321' }] },
        ],
      }), { status: 200 });
    }
    throw new Error(`Should not fetch report before selection: ${url}`);
  };

  const result = await fetchVippsPayouts(CREDS, scope, {}, '2026-10-01', '2026-10-03', mockFetch, Date.parse('2026-10-05T12:00:00Z'));
  assert.equal(result.needsSelection, true);
  assert.equal(result.ledgers.length, 2);
});

test('vippsSettlements closes opening balance, entries, payout and carried balance', () => {
  const settlements = vippsSettlements([{
    ledgerId: '302321',
    currency: 'NOK',
    days: [{
      day: '2026-10-05',
      items: [
        { entryType: 'capture', amount: 100000, balanceBefore: 5000, balanceAfter: 105000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'c1' },
        { entryType: 'refund', amount: -20000, balanceBefore: 105000, balanceAfter: 85000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'r1' },
        { entryType: 'fees-retained', amount: -1500, balanceBefore: 85000, balanceAfter: 83500, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: 'f1' },
        { entryType: 'payout-scheduled', amount: -73500, balanceBefore: 83500, balanceAfter: 10000, currency: 'NOK', ledgerDate: '2026-10-05', pspReference: '302321-2000001', reference: 'Utb. 2000001 Vippsnr 654321' },
      ],
    }],
  }]);
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0]?.netMinor, 73500);
  assert.equal(settlements[0]?.diffMinor, 0);
  assert.equal(settlements[0]?.reference, 'Utb. 2000001 Vippsnr 654321');
});

test('anonymous GET /app/vipps/ renders cleanly without Worker secrets or upstream fetches', async () => {
  const res = await handle(new Request('https://apps.reai.no/app/vipps/'), /** @type {any} */ ({}));
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /Vipps Reconcile/);
  assert.match(body, /portal\.vippsmobilepay\.com/);
  assert.doesNotMatch(body, /clientSecret|subscriptionKey/);
});
