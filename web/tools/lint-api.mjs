import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'acorn';
import { simple } from 'acorn-walk';

const web = fileURLToPath(new URL('../', import.meta.url));
const specUrl = process.env.REAI_SPEC_URL || 'https://app.reai.no/agentsapi/public/catalog';
const methods = ['get', 'post', 'put', 'patch', 'delete'];
const transport = 'worker/lib/reai.js';
const adapter = 'worker/apps/ongoing-wms/sync-do.js';
// Mobile/internal BFF endpoints intentionally excluded from /agentsapi/public but used by ongoing-wms for bundle-expanded picking lines.
const internalBffContracts = {
  '/api/app-commerce/orders': { get: ['delivery', 'page', 'pageSize'] },
  '/api/app-commerce/orders/{id}': { get: [] },
};

function property(node, name) {
  return node?.type === 'ObjectExpression'
    ? node.properties.find((entry) => entry.type === 'Property' && !entry.computed && (entry.key.name ?? entry.key.value) === name)?.value
    : undefined;
}

function queryKeys(node, bindings, seen = new Set()) {
  if (!node || seen.has(node)) return [];
  seen.add(node);
  if (node.type === 'Identifier') return queryKeys(bindings.get(node.name), bindings, seen);
  if (node.type === 'ConditionalExpression') return [...queryKeys(node.consequent, bindings, seen), ...queryKeys(node.alternate, bindings, seen)];
  if (node.type !== 'ObjectExpression') return [];
  return node.properties.flatMap((entry) => {
    if (entry.type === 'SpreadElement') return queryKeys(entry.argument, bindings, seen);
    if (!entry.computed) return [entry.key.name ?? entry.key.value];
    return entry.key.type === 'Literal' ? [entry.key.value] : [];
  });
}

function resolveEndpoint(path) {
  if (path?.type === 'Literal' && typeof path.value === 'string') return path.value;
  if (path?.type === 'TemplateLiteral') return path.quasis.map((part) => part.value.cooked).join('{value}');
  return null;
}

function collectContracts(document) {
  if (document.agentsapi !== 1 || !document.operations) throw new Error('Expected an AgentsAPI catalog.');
  const routes = new Map();
  for (const { method, path, inputs } of Object.values(document.operations)) {
    const verb = method.toLowerCase();
    if (!path.startsWith('/api/') || !methods.includes(verb)) throw new Error('Unexpected management route ' + path);
    const item = routes.get(path) ?? {};
    if (Object.hasOwn(item, verb)) throw new Error('Duplicate operation ' + method + ' ' + path);
    item[verb] = Object.keys(inputs?.query ?? {}).sort();
    routes.set(path, item);
  }
  if (!routes.size) throw new Error('The ReAI catalog has no management operations.');
  return Object.fromEntries([...routes.keys()].sort().map((path) => {
    const item = routes.get(path);
    return [path, Object.fromEntries(methods.filter((method) => item[method]).map((method) => [method, item[method]]))];
  }));
}

function matchRoute(contracts, endpoint) {
  if (Object.hasOwn(contracts, endpoint)) return endpoint;
  const segments = endpoint.split('/');
  return Object.keys(contracts).find((path) => {
    const parts = path.split('/');
    return parts.length === segments.length && parts.every((part, index) => part === segments[index] || part.startsWith('{'));
  });
}

export function lintReaiCalls(source, file, contracts) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const problems = [];
  const bindings = new Map();
  let checked = 0;

  // Resolve unambiguous object bindings for calls that put their query in a local constant.
  simple(ast, {
    VariableDeclarator(node) {
      if (node.id.type !== 'Identifier') return;
      const name = node.id.name;
      bindings.set(name, bindings.has(name) ? null : node.init);
    },
  });
  simple(ast, {
    CallExpression(node) {
      const args = node.arguments;
      const name = node.callee.name;
      const member = !node.callee.computed && node.callee.object?.name === 'reai' ? node.callee.property?.name : undefined;
      if (name !== 'reaiRequest' && name !== 'reaiAll' && !['reaiGet', 'reaiAll', 'reaiPost'].includes(member)) return;

      const path = resolveEndpoint(member ? args[0] : args[1]);
      const report = (message) => problems.push(`${file}:${node.loc.start.line}: ${message}`);
      if (!path) {
        // These two modules forward operations from call sites checked separately.
        const forwarding = !member && args[1]?.type === 'Identifier' && args[1].name === 'path'
          && (file === transport || file === adapter);
        if (!forwarding) report('use a literal ReAI API route or a template with path parameters');
        return;
      }
      if (path.includes('?')) {
        report(`${path}: put query parameters in the query option`);
        return;
      }
      const contractPath = matchRoute(contracts, path);
      const options = member ? undefined : args[2];
      const verb = property(options, 'method');
      if (verb && (verb.type !== 'Literal' || typeof verb.value !== 'string')) {
        report(`${path}: use a literal HTTP method`);
        return;
      }
      const method = (verb?.value ?? (member === 'reaiPost' || property(options, 'body') || property(options, 'form') ? 'POST' : 'GET')).toLowerCase();
      const declared = contractPath && contracts[contractPath][method];
      if (!declared) {
        report(`${method.toUpperCase()} ${path} is missing from the ReAI Public API contract`);
        return;
      }
      checked++;
      const query = queryKeys(member === 'reaiPost' ? undefined : member ? args[1] : property(options, 'query'), bindings);
      if (name === 'reaiAll' || member === 'reaiAll') query.push('page', 'pageSize');
      else if (method === 'get' && declared.includes('pageSize') && (declared.includes('page') || declared.includes('cursor')) && query.length === 0) {
        report(`GET ${path} is paginated; use reaiAll(...) or pass explicit query filters/pageSize`);
      }
      for (const key of new Set(query)) {
        if (!declared.includes(key)) report(`${method.toUpperCase()} ${path} has no query parameter "${key}"`);
      }
    },
  });
  return { checked, problems };
}

async function* scripts(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* scripts(path);
    if (entry.isFile() && path.endsWith('.js')) yield path;
  }
}

async function main() {
  const res = await fetch(specUrl, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Failed to load the ReAI Public API contract from ${specUrl} (HTTP ${res.status}).`);
  const contracts = { ...internalBffContracts, ...collectContracts(await res.json()) };

  let checked = 0;
  const problems = [];
  for await (const file of scripts(join(web, 'worker'))) {
    const result = lintReaiCalls(await readFile(file, 'utf8'), relative(web, file).replaceAll('\\', '/'), contracts);
    checked += result.checked;
    problems.push(...result.problems);
  }
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length) process.exitCode = 1;
  process.stdout.write(`ReAI Public API: checked ${checked} calls, ${problems.length} problem(s).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
