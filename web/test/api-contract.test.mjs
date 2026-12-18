import assert from 'node:assert/strict';
import test from 'node:test';
import { lintReaiCalls } from '../tools/lint-api.mjs';
import { reaiRequest } from '../worker/lib/reai.js';

const contracts = {
  '/api/orders': { get: ['page', 'pageSize', 'status'] },
  '/api/orders/{id}': { get: [] },
};

test('checks methods, path parameters, query keys, pagination and the WMS adapter', () => {
  const source = `
    const query = { status: 'all', ...{ pageSize: '20' } };
    await reaiAll(env, '/api/orders', { ...auth, query });
    await reai.reaiGet(\`/api/orders/\${id}\`);
    await reai.reaiGet('/api/orders', { startIndex: '1' });
    await reaiRequest(env, '/api/orders', auth);
    await reaiRequest(env, '/api/orders', { ...auth, method: 'DELETE' });
    await reaiRequest(env, '/api/orders?status=all', auth);
  `;
  const result = lintReaiCalls(source, 'worker/example.js', contracts);
  assert.equal(result.checked, 4);
  assert.deepEqual(result.problems, [
    'worker/example.js:5: GET /api/orders has no query parameter "startIndex"',
    'worker/example.js:6: GET /api/orders is paginated; use reaiAll(...) or pass explicit query filters/pageSize',
    'worker/example.js:7: DELETE /api/orders is missing from the ReAI Public API contract',
    'worker/example.js:8: /api/orders?status=all: put query parameters in the query option',
  ]);
});

test('serializes repeated ReAI query parameters without dropping any values', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.deepEqual(url.searchParams.getAll('accountNumberPrefix'), ['3000', '3100']);
    assert.equal(url.searchParams.get('limit'), '100');
    return Response.json([]);
  });
  const result = await reaiRequest({}, '/api/chart-of-accounts/accounts', {
    token: 'test',
    query: { accountNumberPrefix: ['3000', '3100'], limit: '100' },
  });
  assert.deepEqual(result, []);
});
