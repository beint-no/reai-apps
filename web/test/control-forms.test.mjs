import test from 'node:test';
import assert from 'node:assert/strict';
import { forms, shortlist } from '../worker/apps/control-forms/forms.js';
import { handle } from '../worker/apps/control-forms/index.js';
import { pdf } from '../apps/shared/control-forms/report.js';

const get = (suffix) => handle(new Request('https://apps.reai.no/app/control-forms/' + suffix));

test('All 42 forms open independently and the six essentials have a dedicated view', async () => {
  assert.equal(new Set(forms.map((f) => f.id)).size, 42);
  const essentials = await (await get('?group=electrician-essentials')).text();
  assert.equal(essentials.match(/class="sheet"/g).length, 6);
  for (const form of forms) {
    assert.equal(essentials.includes('/control-forms/' + form.id + '/'), shortlist.includes(form.id));
    const page = await (await get(form.id + '/')).text();
    assert.doesNotMatch(page, /Prototype/);
    assert.match(page, /Last ned PDF/);
    assert.match(await (await get(form.id + '/?lang=en')).text(), /Download PDF/);
    assert.ok(form.sections.length);
  }
  assert.equal((await get('missing/')).status, 404);
});

test('Repeated records have independent widgets with escaped values and valid offsets', () => {
  const fields = [{ label: 'Site', value: 'Ås (Øst)' }];
  const file = pdf(
    'Circuit schedule',
    Array.from({ length: 32 }, (_, i) => ({ name: 'Circuit ' + i, fields })),
  );
  assert.equal(file.match(/\/Subtype \/Widget/g).length, 32);
  assert.ok(file.includes(String.raw`/V (\305s \050\330st\051)`));
  assert.ok(file.includes('/T (field31)'));
  assert.equal(file.indexOf('xref'), Number(file.split('startxref\n')[1].split('\n')[0]));
  assert.ok(file.match(/\/Type \/Page /g).length > 1);
});

import { sections } from '../worker/apps/control-forms/sections.js';
import { nb } from '../worker/apps/control-forms/nb.js';

test('Every template has matching Norwegian and English record layouts and exports in both languages', () => {
  for (const form of forms) {
    for (const key of [form.group, form.title, ...form.sections.flatMap((s) => [s.name, ...s.fields])])
      assert.ok(nb[key], key);
    const layouts = [true, false].map((no) => {
      const blocks = sections(form, no);
      const file = pdf(
        no ? nb[form.title] : form.title,
        blocks.map((s) => ({ name: s.name, fields: s.fields.map((label) => ({ label, value: 'ÆØÅ 1' })) })),
        no,
        true,
      );
      assert.ok(file.includes('/Ff 4097'));
      assert.ok(!file.includes('PROTOTYPE'));
      return blocks.map((s) => [s.fields.length, s.check, s.repeat]);
    });
    assert.deepEqual(layouts[0], layouts[1]);
  }
});

import { example, likelyAnswer } from '../apps/shared/control-forms/defaults.js';
test('Residential suggestions follow the section layout, and only a clear history overrides them', () => {
  assert.equal(likelyAnswer('risk', 0, 3, []), 1);
  assert.equal(likelyAnswer('risk', 0, 0, []), 2);
  assert.equal(likelyAnswer('risk', 1, 7, []), 3);
  assert.equal(likelyAnswer('risk', 0, 3, [2, 2]), 1);
  assert.equal(likelyAnswer('risk', 0, 3, [2, 2, 1]), 2);
  assert.equal(likelyAnswer('risk', 0, 3, [1, 3, 2]), 1);
  for (const form of forms.filter((f) => [...shortlist, 'low-risk'].includes(f.id))) {
    const layout = sections(form, true);
    if (shortlist.includes(form.id))
      example(form.id, true).forEach((rows, i) => assert.equal(rows[0].length, layout[i].fields.length));
    layout
      .filter((s) => s.check)
      .forEach((block, group) => {
        block.fields.forEach((_, j) => assert.ok(likelyAnswer(form.id, group, j, [])));
        assert.equal(likelyAnswer(form.id, group, block.fields.length, []), 0);
      });
  }
});

test('Preview is optional and all pages have a consistent count and a single sign-off area', async () => {
  const page = await (await get('declaration/')).text();
  assert.match(page, /Forhåndsvis PDF/);
  assert.match(page, /Logo på rapporten/);
  const file = pdf(
    'Samsvarserklæring',
    Array.from({ length: 30 }, (_, i) => ({
      name: 'Måling ' + i,
      fields: [{ label: 'Test', value: 'Kjøkken' }],
    })),
    true,
    true,
    { sign: true },
  );
  const count = file.match(/\/Type \/Page /g).length;
  assert.ok(count > 1);
  for (let i = 1; i <= count; i++) assert.ok(file.includes('(' + i + ' / ' + count + ')'));
  assert.equal(file.match(/Underskrift av ansvarlig person/g).length, 1);
  assert.doesNotMatch(file, /NHO|Tripletex/);
});

test('Electrical risk assessment and pre-execution risk checklist render checklists in both languages', async () => {
  for (const [id, nbTitle, enTitle, checkCount] of [
    ['risk-assessment', 'Risikovurdering', 'Electrical risk assessment', 9],
    ['pre-execution-risk', 'Sjekkliste risikovurdering før utførelse', 'Pre-execution risk checklist', 12],
  ]) {
    const form = forms.find((f) => f.id === id);
    assert.ok(form, id);
    const nbBlocks = sections(form, true);
    const enBlocks = sections(form, false);
    assert.equal(nbBlocks.find((b) => b.check)?.fields.length, checkCount);
    assert.equal(enBlocks.find((b) => b.check)?.fields.length, checkCount);
    const nbPage = await (await get(id + '/')).text();
    const enPage = await (await get(id + '/?lang=en')).text();
    assert.match(nbPage, new RegExp(nbTitle));
    assert.match(enPage, new RegExp(enTitle));
    assert.match(nbPage, /Kunde og virksomhet/);
    assert.match(enPage, /Customer and installer/);
  }
});
