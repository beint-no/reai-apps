import { spawnSync } from 'node:child_process';
import { access, readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
await access(join(root, 'web/public/index.html')).catch(() => {
  throw new Error('Build web/public with tools/web/build.py --offline before running the site linter.');
});
import { forms } from "../../web/worker/apps/control-forms/forms.js";
const apps = JSON.parse(await readFile(join(root, 'apps.json'), 'utf8'));
const rendered = await mkdtemp(join(tmpdir(), 'reai-apps-html-'));
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      // Anonymous page rendering never instantiates a Durable Object.
      return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

try {
  const { default: worker } = await import('../../web/worker.js');
  globalThis.fetch = async () => {
    throw new Error('App HTML lint must render without upstream requests.');
  };
  const routes = Object.values(apps).filter(app => app.platform === 'web').map(app => app.route);
  for (const route of [...routes, '/app/dmp/setup', '/app/dmp/report', '/app/dmp/sample', '/app/dmp/sign', '/app/dmp/certificate', '/app/pdf-protect/', ...forms.map(form => '/app/control-forms/' + form.id + '/')]) {
    const response = await worker.fetch(new Request(new URL(route, 'https://apps.reai.no')), {});
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
      throw new Error(`${route} returned HTTP ${response.status} instead of an HTML page.`);
    }
    const file = join(rendered, route, 'index.html');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await response.text());
  }
  for (const downloadRoute of ['/app/svenn/template.csv']) {
    const response = await worker.fetch(new Request(new URL(downloadRoute, 'https://apps.reai.no')), {});
    if (!response.ok) {
      throw new Error(`${downloadRoute} returned HTTP ${response.status}.`);
    }
    const file = join(rendered, downloadRoute.replace(/^\//, ''));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await response.text());
  }
  hooks.deregister();
  const result = spawnSync(process.execPath, [
    join(root, 'tools/lint.mjs'), '-dir', root, '-rendered-html', rendered, ...process.argv.slice(2),
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(rendered, { recursive: true, force: true });
}
