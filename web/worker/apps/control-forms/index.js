// @ts-check
import { html, htmlResponse } from '../../lib/html.js';
import { errorResponse } from '../../lib/http.js';
import { forms, shortlist } from './forms.js';
import { nb } from './nb.js';
import { sections } from './sections.js';
const base = '/app/control-forms/';
const groups = ['All forms', 'Electrician essentials', ...new Set(forms.map((f) => f.group))];
/** @param {string} s */
const slug = (s) => s.toLowerCase().replaceAll(' ', '-');
/** @param {string} group */
const select = (group) =>
  forms.filter(
    (f) =>
      group === 'All forms' ||
      (group === 'Electrician essentials' ? shortlist.includes(f.id) : f.group === group),
  );
/** @param {Request} request */
export async function handle(request) {
  const url = new URL(request.url);
  const id = url.pathname.slice(base.length).replace(/\/$/, '');
  const sheet = forms.find((f) => f.id === id);
  const no = url.searchParams.get('lang') !== 'en';
  /** @param {string} n @param {string} e */
  const t = (n, e) => (no ? n : e);
  if (id && !sheet) return errorResponse(t('Ukjent skjema', 'Unknown form'), 404);
  /** @param {string} key */
  const tr = (key) => (no ? (nb[key] ?? key) : key);
  const current = groups.find((g) => slug(g) === url.searchParams.get('group')) ?? sheet?.group ?? 'All forms';
  const demo = url.searchParams.get('demo') === '1';
  const mode = demo ? '&demo=1' : '';
  const lang = (no ? '' : '&lang=en') + mode;
  /** @param {string} group */
  const link = (group) => base + '?group=' + slug(group) + lang;
  const title = sheet ? tr(sheet.title) : t('Kontrollskjemaer', 'Control forms');
  const path = base + (sheet ? id + '/' : '') + '?group=' + slug(current);
  const catalog = () =>
    html` ${(current === 'Electrician essentials' || current === 'All forms') && html`<div class="try"><strong>${t('Kjøkkenoppussing · Eksempelveien 8', 'Kitchen renovation · Eksempelveien 8')}</strong><a href="${base}risk/?group=electrician-essentials&demo=1${no ? '' : '&lang=en'}">${t('Prøv ferdig utfylt prosjekt', 'Try a prefilled project')} →</a></div>`}
      <details class="library" id="library">
        <summary>${t('Mine prosjekter og skjemaer', 'My projects and forms')} <span id="total"></span></summary>
        <p>
          ${t('Lagres kun i denne nettleseren. Ta sikkerhetskopi før du bytter enhet eller sletter nettleserdata.', 'Saved only in this browser. Back up before changing devices or clearing browser data.')}
        </p>
        <div class="line">
          <input
            id="filter"
            type="search"
            aria-label="${t('Søk i lagrede skjemaer', 'Find saved forms')}"
            placeholder="${t('Prosjekt, adresse eller kunde', 'Project, site or customer')}"
          />
          <button type="button" id="backup">${t('Last ned sikkerhetskopi', 'Download backup')}</button
          ><label class="import"
            >${t('Importer sikkerhetskopi', 'Import backup')} <input type="file" id="restore" accept=".json"
          /></label>
        </div>
        <div id="saved"></div>
      </details>
      <div class="catalog">
        <nav aria-label="${t('Fagområder', 'Industries')}">
          ${groups.map((g) => html`<a href="${link(g)}" aria-current="${g === current ? 'page' : 'false'}">${tr(g)}<small>${select(g).length}</small></a>`)}
        </nav>
        <section>
          <div class="line">
            <h2>${tr(current)}</h2>
            <input
              id="search"
              type="search"
              placeholder="${t('Søk i skjemaer', 'Search forms')}"
              aria-label="${t('Søk i skjemaer', 'Search forms')}"
            />
          </div>
          <div class="cards">
            ${select(current).map((f) => html`<a class="sheet" href="${base}${f.id}/?group=${slug(current)}${lang}"><span>${tr(f.group)}</span><strong>${tr(f.title)}</strong><small>${f.sections.map((s) => tr(s.name)).join(' · ')}</small><b>${t('Åpne skjema', 'Open form')} →</b></a>`)}
          </div>
          <p hidden role="status">${t('Ingen treff i denne gruppen.', 'No matches in this group.')}</p>
        </section>
      </div>`;
  const editor = () =>
    sheet &&
    html`<div class="editor">
      <div id="blocks">
        ${
          shortlist.includes(id) &&
          html`<div id="example" class="try" hidden>
            <strong
              >${demo ? t('Eksempelprosjekt · Fiktive opplysninger', 'Example project · Fictional details') : t('Prøv med eksempeldata', 'Try sample data')}</strong
            >
            <a href="${path}${no ? '' : '&lang=en'}${demo ? '' : '&demo=1'}"
              >${demo ? t('Start uten eksempeldata', 'Start without sample data') : t('Fyll inn eksempelprosjekt', 'Fill example project')}
              →</a
            >
          </div>`
        }
        <div id="reuse" hidden>
          <label
            >${t('Hent prosjektopplysninger', 'Reuse project details')}<select id="projects">
              <option value="">${t('Velg prosjekt', 'Choose project')}</option>
            </select></label
          >
        </div>
        ${sections(sheet, no).map(
          (s, i) =>
            html`<section class="block">
              <h2>${s.name}</h2>
              <div class="row ${s.check ? 'checks' : ''}">
                ${s.fields.map((field, j) =>
                  s.check
                    ? html`<label
                          ><span class="prompt">${field}</span
                          ><select>
                            <option value="">—</option>
                            ${[t('Ja', 'Yes'), t('Nei', 'No'), t('Ikke aktuelt', 'Not applicable')].map((v) => html`<option>${v}</option>`)}
                          </select></label
                        ><label
                          ><span class="comment">${t('Kommentar', 'Comment')}</span
                          ><input autocomplete="off" maxlength="220"
                        /></label>`
                    : html`<label
                        ><span class="prompt">${field}</span
                        >${field === t('Merknader', 'Additional notes') || field === t('Erklæringstekst', 'Declaration text') ? html`<textarea autocomplete="off" rows="4" maxlength="900"></textarea>` : html`<input autocomplete="off" type="${(i === 0 && j === 5) || /dato| date$|^date$|^påbegynt$|^ferdigstilt$/i.test(field) ? 'date' : 'text'}" maxlength="220" />`}</label
                      >`,
                )}
              </div>
              ${
                s.check &&
                html`<div class="review" hidden>
                  <p>
                    ${t('Forslag teller først når du har kontrollert svarene.', 'Suggested answers only count after review.')}
                  </p>
                  <button type="button" class="accept">
                    ${t('Jeg har kontrollert svarene i denne delen', 'I have checked this section')}</button
                  ><button type="button" class="clear">${t('Fjern forslag', 'Clear suggestions')}</button>
                </div>`
              }
              ${s.repeat && html`<button type="button" class="add">+ ${t('Legg til rad', 'Add another entry')}</button>`}
            </section>`,
        )}
        <div id="extras">
          ${
            [
              'risk',
              'inspection',
              'circuits',
              'low-risk',
              'declaration',
              'cable',
              'film',
              'risk-assessment',
              'pre-execution-risk',
            ].includes(id) &&
            html`<details class="supplement">
              <summary>
                ${t('Kundeadresse, kontaktperson og overlevering', 'Customer address, contact and handover')}
              </summary>
              <div class="row">
                ${[t('Kundeadresse', 'Customer address'), t('Kontaktperson', 'Contact person'), t('Overlevert dato', 'Handover date'), t('Leveringsmåte', 'Delivery method')].map((label, i) => html`<label><span class="prompt">${label}</span><input type="${i === 2 ? 'date' : 'text'}" autocomplete="off" maxlength="180" /></label>`)}
              </div>
            </details>`
          }
        </div>
      </div>
      <aside>
        <h2 id="status">${t('Nytt skjema', 'New form')}</h2>
        <p id="count"></p>
        <button type="button" hidden id="pending"></button>
        <progress value="0" max="1"></progress>
        <button type="button" id="save">${t('Lagre utkast', 'Save draft')}</button>
        <button type="button" id="preview">${t('Forhåndsvis PDF', 'Preview PDF')}</button>
        <dialog id="report" aria-labelledby="report-heading">
          <div class="report-tools">
            <strong id="report-heading">${t('Forhåndsvisning', 'Preview')}</strong>
            <button type="button" id="zoom">${t('Forstørr', 'Zoom in')}</button>
            <button type="button" id="save-pdf">${t('Last ned PDF', 'Download PDF')} ↓</button>
            <button type="button" id="close-report">${t('Lukk', 'Close')} ×</button>
          </div>
          <div id="pages" tabindex="0"></div>
        </dialog>
        <button type="button" id="download">${t('Last ned PDF', 'Download PDF')} ↓</button>
        <button type="button" id="finish">${t('Ferdigstill', 'Complete')}</button>
        <button type="button" id="revise" hidden>${t('Ny revisjon', 'New revision')}</button>
        <p>
          ${t('Lagres bare i denne nettleseren. Last ned en sikkerhetskopi fra prosjektlisten. Ferdigstilling låser kopien uten å signere den.', 'Saved in this browser only. Back up from your project list. Completing locks the copy without signing it.')}
        </p>
        <details class="branding">
          <summary>${t('Logo på rapporten', 'Report logo')}</summary>
          <p>
            ${t('Velg en logo du har rett til å bruke. Gjelder bare denne visningen og lagres ikke.', 'Choose a logo you have permission to use. It applies to this view only and is not saved.')}
          </p>
          <label
            >${t('PNG eller JPEG', 'PNG or JPEG')}<input id="logo" type="file" accept="image/png,image/jpeg"
          /></label>
          <button type="button" id="clear-logo" hidden>${t('Fjern logo', 'Remove logo')}</button>
        </details>
        <a href="${link(current)}#library">${t('Mine skjemaer', 'My forms')}</a>
      </aside>
    </div>`;
  return htmlResponse(
    html`<!doctype html>
      <html lang="${t('nb', 'en')}">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${title} | ReAI</title>
          <meta
            name="description"
            content="${t('Fyll ut kontrollskjemaer for ulike fag, organiser dem per prosjekt og last ned redigerbare PDF-er.', 'Complete industry forms, organise them by project and download editable PDFs.')}"
          />
          <link rel="icon" href="/favicon.svg" />
          <link rel="stylesheet" href="/app/shared/tokens.css" />
          <link rel="stylesheet" href="/app/shared/control-forms/style.css?v=5" />
          <script type="module" src="/app/shared/control-forms/workspace.js?v=6"></script>
        </head>
        <body>
          <dialog id="confirm-action">
            <form method="dialog">
              <p></p>
              <button type="submit" value="cancel">${t('Avbryt', 'Cancel')}</button>
              <button type="submit" value="yes">${t('Bekreft', 'Confirm')}</button>
            </form>
          </dialog>
          <header>
            <div class="wrap">
              <a href="${t('/web-apps/', '/en/web-apps/')}"><b>ReAI</b> / ${t('Nettapper', 'Web apps')}</a>
              <a href="${sheet ? link(current) : link('Electrician essentials')}"
                >${sheet ? '← ' + tr(current) : tr('Electrician essentials') + ' →'}</a
              >
              <a id="language" href="${path}${mode}${no ? '&lang=en' : ''}">${t('English', 'Norsk')}</a>
            </div>
          </header>
          <main class="wrap">
            <div class="intro">
              <span>${sheet ? tr(sheet.group) : t('Bransjeverktøy', 'Industry tools')}</span>
              <h1>${title}</h1>
              ${!sheet && html`<p>${t('Velg fagområde, fyll ut skjemaet og lagre det på prosjektet eller last ned PDF.', 'Choose a trade, fill out a form and save it to a project or download a PDF.')}</p>`}
            </div>
            <p id="warning" role="alert"></p>
            ${sheet ? editor() : catalog()}
          </main>
        </body>
      </html>`,
  );
}
