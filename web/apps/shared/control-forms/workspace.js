// @ts-check
import { likelyAnswer, today, example } from './defaults.js';
import { pdf } from './report.js';
/** @typedef {{id:string,type:string,title:string,updated:string,complete:boolean,values:string[][][],parent:string, extra?:string[], suggestions?:number[], demo?:boolean}} Entry */
const no = document.documentElement.lang === 'nb';
/** @param {string} n @param {string} e */
const t = (n, e) => (no ? n : e);
/** @param {string} id */
function el(id) {
  const node = document.getElementById(id);
  if (!node) throw Error(id);
  return node;
}
const prefix = 'reai.forms.v1.';
const type = location.pathname.split('/')[3] ?? '';
const title = document.querySelector('h1')?.textContent ?? '';
const warning = el('warning');
/** @param {string} msg */
function warn(msg) {
  warning.textContent = msg;
  if (msg) warning.scrollIntoView({ block: 'center' });
}
/** @param {string} id @returns {Entry|null} */
const load = (id) => JSON.parse(localStorage.getItem(prefix + id) ?? 'null');
function entries() {
  /** @type {Entry[]} */
  const all = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix)) {
      const entry = load(key.slice(prefix.length));
      if (entry) all.push(entry);
    }
  }
  return all.sort((a, b) => b.updated.localeCompare(a.updated));
}
/** @param {Blob} blob @param {string} name */
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/** @param {Entry} item */
function project(item) {
  return item.values[0]?.[0]?.slice(0, 3).filter(Boolean).join(' · ') || t('Uten prosjekt', 'No project');
}
/** @param {boolean} complete */
const statusText = (complete) => (complete ? t('Ferdigstilt', 'Completed') : t('Utkast', 'Draft'));
function catalog() {
  const search = el('search'),
    filter = el('filter'),
    restore = el('restore');
  if (!(
    search instanceof HTMLInputElement &&
    filter instanceof HTMLInputElement &&
    restore instanceof HTMLInputElement
  ))
    return;
  search.oninput = () => {
    let matches = 0;
    for (const card of document.querySelectorAll('a.sheet')) {
      if (!(card instanceof HTMLElement)) continue;
      card.hidden = !card.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
      if (!card.hidden) matches++;
    }
    const empty = document.querySelector('[role=status]');
    if (empty instanceof HTMLElement) empty.hidden = matches > 0;
  };
  function list() {
    const all = entries();
    el('total').textContent = String(all.length);
    const saved = el('saved');
    saved.replaceChildren();
    const q = filter instanceof HTMLInputElement ? filter.value.trim().toLowerCase() : '';
    for (const item of all) {
      const summary =
        project(item) +
        ' · ' +
        item.title +
        ' · ' +
        statusText(item.complete) +
        ' · ' +
        item.updated.slice(0, 10);
      if (!summary.toLowerCase().includes(q)) continue;
      const line = document.createElement('div');
      line.className = 'line';
      const a = document.createElement('a');
      a.href =
        '/app/control-forms/' + encodeURIComponent(item.type) + '/' + (no ? '' : '?lang=en') + '#' + item.id;
      a.textContent = summary;
      const remove = document.createElement('button');
      remove.textContent = t('Slett', 'Delete');
      remove.onclick = async () => {
        if (await approve(t('Slett denne lokale kopien?', 'Delete this local copy?') + '\n' + summary)) {
          localStorage.removeItem(prefix + item.id);
          list();
        }
      };
      line.appendChild(a);
      line.appendChild(remove);
      saved.appendChild(line);
    }
    if (!saved.childElementCount)
      saved.textContent = t('Ingen lagrede skjemaer funnet.', 'No saved forms found.');
  }
  filter.oninput = list;
  el('backup').onclick = () =>
    download(
      new Blob([JSON.stringify({ version: 1, entries: entries() })], { type: 'application/json' }),
      'ReAI-' + new Date().toISOString().slice(0, 10) + '.json',
    );
  restore.onchange = async () => {
    const file = restore.files?.[0];
    if (!file) return;
    try {
      if (file.size > 10000000) throw Error();
      const data = JSON.parse(await file.text());
      if (data.version !== 1 || !Array.isArray(data.entries)) throw Error();
      /** @type {Entry[]} */
      const imported = data.entries;
      for (const item of imported) {
        if (
          ![item.id, item.title, item.type, item.updated, item.parent].every((v) => typeof v === 'string') ||
          !/^[-a-z0-9]+$/.test(item.type) ||
          !/^[-a-f0-9]{36}$/.test(item.id) ||
          typeof item.complete !== 'boolean' ||
          !Array.isArray(item.values) ||
          !item.values.every(
            (block) =>
              Array.isArray(block) &&
              block.length <= 500 &&
              block.every(
                (row) => Array.isArray(row) && row.every((v) => typeof v === 'string' && v.length <= 900),
              ),
          )
        )
          throw Error();
      }
      let count = 0;
      for (const item of imported) {
        const existing = load(item.id);
        if (existing && JSON.stringify(existing) === JSON.stringify(item)) continue;
        if (existing) item.id = crypto.randomUUID();
        localStorage.setItem(prefix + item.id, JSON.stringify(item));
        count++;
      }
      list();
      warn(t('Importert: ', 'Imported: ') + count);
    } catch {
      list();
      warn(
        t('Kontroller sikkerhetskopien og ledig lagringsplass.', 'Check your backup file and available space.'),
      );
    }
    restore.value = '';
  };
  if (location.hash === '#library') el('library').setAttribute('open', '');
  list();
}
const blocks = [...document.querySelectorAll('.block')];
/** @param {Element} node */
function controls(node) {
  return /** @type {Array<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>} */ ([
    ...node.querySelectorAll('input, textarea, select'),
  ]);
}
function values() {
  return blocks.map((b) =>
    [...b.querySelectorAll('.row')].map((row) =>
      controls(row).map((c) =>
        c instanceof HTMLSelectElement
          ? String(c.hasAttribute('data-suggested') ? 0 : c.selectedIndex)
          : c.value,
      ),
    ),
  );
}
function read() {
  return blocks.flatMap((block) =>
    [...block.querySelectorAll('.row')].map((row, i, rows) => ({
      name: (block.querySelector('h2')?.textContent ?? '') + (rows.length > 1 ? ' ' + (i + 1) : ''),
      fields: [...row.querySelectorAll('label')].map((label) => ({
        label: label.querySelector('span')?.textContent ?? '',
        value: label.querySelector('[data-suggested]') ? '' : (controls(label)[0]?.value ?? ''),
      })),
    })),
  );
}
function editor() {
  let dirty = false;
  /** @type {Entry|null} */
  let record = null;
  const questions = blocks.flatMap(controls).filter((c) => c instanceof HTMLSelectElement);
  const demo =
    new URLSearchParams(location.search).get('demo') === '1' &&
    ['risk', 'inspection', 'declaration', 'circuits', 'film', 'cable'].includes(type);
  const pending = () => questions.filter((c) => c.hasAttribute('data-suggested'));
  const extras = controls(el('extras'));
  function reportData() {
    const data = read();
    const project = data[0],
      contacts = data[1];
    if (!project || !contacts || contacts.name !== t('Kunde og virksomhet', 'Customer and installer'))
      return data;
    const [number, address, customer, company, author, date] = project.fields;
    const [email, phone, ...details] = contacts.fields;
    if (!number || !address || !customer || !company || !author || !date || !email || !phone) return data;
    const extra = extras.map((input) => ({
      label: input.closest('label')?.querySelector('span')?.textContent ?? '',
      value: input.value,
    }));
    const assignment = data[2]?.name === t('Oppdrag', 'Assignment') ? data.splice(2, 1)[0] : undefined;
    return [
      { name: t('Kunde', 'Customer'), fields: [customer, number, ...extra.slice(0, 2), phone, email] },
      {
        name: t('Anleggsopplysninger', 'Site details'),
        fields: [address, date, ...(assignment?.fields ?? [])],
      },
      { name: t('Utførende virksomhet', 'Installer'), fields: [company, author, ...details] },
      ...data.slice(2),
      ...(extra.length > 2 ? [{ name: t('Overlevering', 'Handover'), fields: extra.slice(2) }] : []),
    ];
  }
  const setDirty = () => {
    dirty = true;
    update();
  };
  function update() {
    const remaining = pending().length;
    el('pending').hidden = !remaining;
    el('pending').textContent = remaining + t(' forslag til gjennomgang', ' suggestions to review');
    for (const block of blocks) {
      const panel = block.querySelector('.review');
      if (panel instanceof HTMLElement) panel.hidden = !block.querySelector('[data-suggested]');
    }
    const fields = read().flatMap((b) => b.fields);
    const count = fields.filter((f) => f.value.trim()).length;
    el('count').textContent = count + ' / ' + fields.length + t(' felt utfylt', ' fields filled');
    el('status').textContent = dirty
      ? t('Ulagrede endringer', 'Unsaved changes')
      : record
        ? statusText(record.complete)
        : t('Nytt skjema', 'New form');
    document.querySelector('aside progress')?.setAttribute('value', String(count / fields.length));
  }
  function lock() {
    const done = !!record?.complete;
    for (const c of controls(el('blocks'))) c.disabled = done;
    for (const b of document.querySelectorAll('#blocks button,#save,#finish'))
      if (b instanceof HTMLElement) b.hidden = done;
    el('revise').hidden = !done;
    el('reuse').hidden = !!record || demo || !el('projects').querySelector('option:not([value=""])');
    update();
  }
  /** @param {Element} block */
  function addRow(block) {
    const add = block.querySelector('.add');
    const row = block.querySelector('.row')?.cloneNode(true);
    if (!add || !(row instanceof HTMLElement)) throw Error();
    for (const c of controls(row)) c.value = '';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = t('Fjern rad', 'Remove entry');
    remove.onclick = () => {
      row.remove();
      setDirty();
    };
    row.appendChild(remove);
    block.insertBefore(row, add);
    return row;
  }
  for (const block of blocks)
    block.querySelector('.add')?.addEventListener('click', () => {
      addRow(block).querySelector('input')?.focus();
      setDirty();
    });
  /** @param {string[][][]} data */
  function populate(data) {
    for (const [i, rows] of data.entries()) {
      const block = blocks[i];
      if (!block) throw Error();
      for (const [j, fields] of rows.entries()) {
        const row = j ? addRow(block) : block.querySelector('.row');
        if (!row) throw Error();
        const inputs = controls(row);
        if (inputs.length !== fields.length) throw Error();
        inputs.forEach((input, k) => {
          const value = fields[k] ?? '';
          if (input instanceof HTMLSelectElement) input.selectedIndex = Number(value);
          else input.value = value;
        });
      }
    }
  }
  const language = el('language');
  function syncLink() {
    const hash = record ? '#' + record.id : '';
    history.replaceState(null, '', location.pathname + location.search + hash);
    if (language instanceof HTMLAnchorElement) language.hash = hash;
  }
  /** @param {boolean} done */
  async function save(done) {
    try {
      const data = values(),
        p = data[0]?.[0] ?? [];
      if (!p[0]?.trim() && !p[1]?.trim()) {
        warn(t('Fyll inn prosjektnummer eller adresse.', 'Enter a project number or site address.'));
        return;
      }
      if (done && pending().length) {
        warn(
          t(
            'Kontroller de foreslåtte svarene før ferdigstilling.',
            'Review suggested answers before completing.',
          ),
        );
        pending()[0]?.focus();
        return;
      }
      if (done) {
        if (
          !blocks
            .slice(1, -1)
            .flatMap(controls)
            .some((c) => c.value.trim())
        ) {
          warn(t('Fyll ut fagopplysninger før ferdigstilling.', 'Add form details before completing.'));
          return;
        }
        try {
          pdf(title, reportData(), no, true);
        } catch {
          warn(
            t(
              'Kontroller spesialtegn og antall linjer før ferdigstilling.',
              'Check special characters and line count before completing.',
            ),
          );
          return;
        }
        const missing = [...document.querySelectorAll('.checks select')].find(
          (c) => c instanceof HTMLSelectElement && c.selectedIndex < 1,
        );
        if (missing instanceof HTMLSelectElement) {
          warn(t('Velg svar for alle kontrollpunkter.', 'Answer the checklist before completing.'));
          missing.focus();
          return;
        }
        if (!p.slice(2).every((x) => x.trim())) {
          warn(
            t('Fyll inn kunde, virksomhet, utført av og dato.', 'Enter customer, company, preparer and date.'),
          );
          return;
        }
        if (
          !(await approve(
            t(
              'Lås denne kopien? Du kan lage en ny revisjon senere.',
              'Lock this copy? You can create a new revision later.',
            ),
          ))
        )
          return;
      }
      if (record && record.updated && load(record.id)?.updated !== record.updated) {
        warn(
          t(
            'Kopien er endret i en annen fane. Last siden på nytt.',
            'Changed in another tab. Reload the page.',
          ),
        );
        return;
      }
      const item = {
        id: record?.id ?? crypto.randomUUID(),
        parent: record?.parent ?? '',
        title,
        type,
        updated: new Date().toISOString(),
        complete: done,
        values: data,
        extra: extras.map((input) => input.value),
        demo: record?.demo ?? demo,
        suggestions: questions.map((c) => (c.hasAttribute('data-suggested') ? c.selectedIndex : 0)),
      };
      localStorage.setItem(prefix + item.id, JSON.stringify(item));
      record = item;
      dirty = false;
      warn('');
      syncLink();
      lock();
    } catch {
      warn(t('Kunne ikke lagre lokalt. Last ned PDF.', 'Local save failed. Download PDF.'));
    }
  }
  el('save').onclick = () => save(false);
  el('finish').onclick = () => save(true);
  el('revise').onclick = () => {
    if (!record?.complete) return;
    record = { ...record, parent: record.id, id: crypto.randomUUID(), updated: '', complete: false };
    dirty = true;
    lock();
  };
  /** @type {import('./report.js').Logo|undefined} */
  let logo;
  const logoFile = el('logo');
  if (logoFile instanceof HTMLInputElement) {
    const clear = () => {
      logoFile.value = '';
      logo = undefined;
      el('clear-logo').hidden = true;
    };
    el('clear-logo').onclick = clear;
    logoFile.onchange = async () => {
      const file = logoFile.files?.[0];
      if (!file) {
        clear();
        return;
      }
      try {
        if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5000000) throw Error();
        const bitmap = await createImageBitmap(file);
        if (file !== logoFile.files?.[0]) {
          bitmap.close();
          return;
        }
        const image = document.createElement('canvas');
        image.width = 480;
        image.height = 180;
        const ctx = image.getContext('2d');
        if (!ctx) throw Error();
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 480, 180);
        const scale = Math.min(480 / bitmap.width, 180 / bitmap.height);
        const w = bitmap.width * scale,
          h = bitmap.height * scale;
        ctx.drawImage(bitmap, 0, (180 - h) / 2, w, h);
        bitmap.close();
        const jpeg = Array.from(atob(image.toDataURL('image/jpeg', 0.94).split(',')[1] ?? ''), (c) =>
          c.charCodeAt(0).toString(16).padStart(2, '0'),
        ).join('');
        logo = { jpeg, image };
        el('clear-logo').hidden = false;
        warn('');
      } catch {
        clear();
        warn(t('Velg en PNG- eller JPEG-fil under 5 MB.', 'Choose a PNG or JPEG under 5 MB.'));
      }
    };
  }
  const dialog = el('report'),
    pages = el('pages');
  if (!(dialog instanceof HTMLDialogElement)) throw Error();
  let currentPdf = '';
  const savePdf = () =>
    download(
      new Blob([currentPdf], { type: 'application/pdf' }),
      'ReAI-' + title.replaceAll(' ', '-') + '.pdf',
    );
  function toggleZoom(on = false) {
    pages.classList.toggle('zoom', on);
    el('zoom').textContent = on ? t('Tilpass bredde', 'Fit width') : t('Forstørr', 'Zoom in');
  }
  el('zoom').onclick = () => toggleZoom(!pages.classList.contains('zoom'));
  el('close-report').onclick = () => dialog.close();
  dialog.onclose = () => {
    pages.replaceChildren();
    currentPdf = '';
  };
  el('save-pdf').onclick = savePdf;
  /** @param {boolean} preview */
  function render(preview) {
    try {
      pages.replaceChildren();
      currentPdf = pdf(
        (record?.demo ?? demo) ? 'DEMO - ' + title : title,
        reportData(),
        no,
        !!record?.complete,
        { logo, preview: preview ? pages : undefined, sign: true },
      );
      warn('');
      if (preview && dialog instanceof HTMLDialogElement) {
        toggleZoom();
        dialog.showModal();
        pages.scrollTop = 0;
        pages.scrollLeft = 0;
      } else savePdf();
    } catch {
      pages.replaceChildren();
      warn(t('Kontroller spesialtegn og antall linjer i feltene.', 'Check special characters and line count.'));
    }
  }
  el('download').onclick = () => render(false);
  el('preview').onclick = () => render(true);
  document.addEventListener('input', (event) => {
    if (event.target !== el('projects')) setDirty();
  });
  document.addEventListener('click', async (e) => {
    const a = e.target instanceof Element ? e.target.closest('a') : null;
    if (!dirty || !a || a.download) return;
    e.preventDefault();
    if (await approve(t('Forlat uten å lagre endringene?', 'Leave without saving changes?')))
      location.assign(a.href);
  });
  el('pending').onclick = () => pending()[0]?.focus();
  questions.forEach((c) =>
    c.addEventListener('input', () => {
      c.removeAttribute('data-suggested');
      warn('');
    }),
  );
  for (const block of blocks) {
    for (const action of ['accept', 'clear']) {
      block.querySelector('.' + action)?.addEventListener('click', () => {
        for (const c of pending().filter((c) => block.contains(c))) {
          if (action === 'clear') c.selectedIndex = 0;
          c.removeAttribute('data-suggested');
        }
        warn('');
        setDirty();
      });
    }
  }
  if (location.hash) {
    record = load(location.hash.slice(1));
    if (!record || record.type !== type || record.values.length !== blocks.length) {
      el('blocks').hidden = true;
      throw Error();
    }
    populate(record.values);
    extras.forEach((input, i) => {
      input.value = record?.extra?.[i] ?? '';
    });
    if (!record.complete)
      questions.forEach((c, i) => {
        const suggestion = record?.suggestions?.[i];
        if (suggestion && [1, 2, 3].includes(suggestion)) {
          c.selectedIndex = suggestion;
          c.dataset.suggested = 'true';
        }
      });
    syncLink();
  } else {
    const exampleBar = document.getElementById('example');
    if (exampleBar) exampleBar.hidden = false;
    const first = blocks[0]?.querySelector('input[type=date]');
    if (first instanceof HTMLInputElement) first.value = today();
    if (demo) populate(example(type, no));
    const all = entries().filter((item) => !item.demo);
    const history = demo
      ? []
      : all.filter((item) => item.type === type && item.complete && !item.parent).slice(0, 20);
    let group = 0;
    for (const [i, block] of blocks.entries()) {
      const selects = questions.filter((c) => block.contains(c));
      if (!selects.length) continue;
      selects.forEach((c, j) => {
        const answer = likelyAnswer(
          type,
          group,
          j,
          history.map((item) => Number(item.values[i]?.[0]?.[j * 2])),
        );
        if (!answer) return;
        c.selectedIndex = answer;
        c.dataset.suggested = 'true';
      });
      group++;
    }
    const picker = el('projects');
    const seen = new Set();
    if (picker instanceof HTMLSelectElement) {
      for (const item of all) {
        const label = project(item);
        if (seen.has(label)) continue;
        seen.add(label);
        picker.add(new Option(label, item.id));
        el('reuse').hidden = false;
      }
      picker.onchange = async () => {
        const source = load(picker.value);
        if (!source) return;
        if (
          values()[0]?.[0]?.slice(0, 5).some(Boolean) &&
          !(await approve(t('Erstatt prosjektfeltene?', 'Replace project fields?')))
        )
          return;
        const p = source.values[0]?.[0];
        if (p) {
          extras.slice(0, 2).forEach((input, i) => {
            input.value = source.extra?.[i] ?? '';
          });
          const business = source.values[1]?.[0];
          if (
            business &&
            blocks[1]?.querySelector('h2')?.textContent ===
              t('Kunde og virksomhet', 'Customer and installer') &&
            [
              'risk',
              'inspection',
              'declaration',
              'circuits',
              'low-risk',
              'cable',
              'film',
              'risk-assessment',
              'pre-execution-risk',
            ].includes(source.type)
          ) {
            populate([[[...p.slice(0, 5), today()]], [business]]);
          } else populate([[[...p.slice(0, 5), today()]]]);
        }
        setDirty();
      };
    }
  }
  lock();
}
try {
  if (type) editor();
  else catalog();
} catch {
  warn(t('Kan ikke åpne lokale data i denne nettleseren.', 'Cannot open local data in this browser.'));
}
/** @param {string} message @returns {Promise<boolean>} */
function approve(message) {
  const dialog = el('confirm-action');
  if (!(dialog instanceof HTMLDialogElement)) return Promise.resolve(false);
  const body = dialog.querySelector('p');
  if (body) body.textContent = message;
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === 'yes');
    dialog.showModal();
  });
}
