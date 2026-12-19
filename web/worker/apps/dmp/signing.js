// @ts-check
import { html } from '../../lib/html.js';
import { HttpError } from '../../lib/http.js';
import { reaiAll, reaiOrigin, reaiRequest } from '../../lib/reai.js';
import { reaiBadge, reaiCallout, reaiCard } from '../../lib/ui.js';

/** @typedef {import('../../lib/types.d.ts').Env} Env */
/** @typedef {import('./report.js').Connection} Connection */
/** @typedef {{id:number, attachmentId:number, filename:string, archived:boolean, agreementId?:number|null, signingStatus:string, createdAt:string|null}} Document */
/** @typedef {{signerEmail:string, status:string, emailSentAt?:string|null, signedAt?:string|null}} Signer */
/** @typedef {{documentId:number, signingStatus:string, signRequests:Signer[]}} Signing */
/** @typedef {{name:string, email:string}} User */

const path = '/app/dmp/sign';
const maxBytes = 8 * 1024 * 1024;
const filename = /^DMP-2026-(\d{4}-\d{3})-([a-f0-9]{32})\.pdf$/;

/** @param {ArrayBuffer} bytes */
async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

/** @param {string|null} date */
function oslo(date) {
  if (!date) return 'Time unavailable';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Oslo',
  }).format(Date.parse(date));
}

/** @param {Document} doc */
function link(doc) {
  return path + '?file=' + encodeURIComponent(doc.filename);
}

/** @param {Document} doc @param {URL} url */
function redirect(doc, url) {
  return new Response(null, { status: 303, headers: { location: new URL(link(doc), url).href, 'cache-control': 'no-store' } });
}

/** @param {Env} env @param {Connection} connection @param {Document} doc */
async function pdf(env, connection, doc) {
  const response = await fetch(`${reaiOrigin(env)}/api/documents/${doc.id}/content`, {
    headers: {
      authorization: 'Bearer ' + connection.token, 'x-tenant-id': String(connection.tenantId),
      accept: '*/*', 'accept-language': 'en',
    },
    redirect: 'manual', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > maxBytes * 2) {
    throw new HttpError(502, 'Could not read the report PDF. Check the document in ReAI.');
  }
  const bytes = await response.arrayBuffer();
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new HttpError(400, 'Expected a PDF document.');
  return bytes;
}

/** @param {Document[]} docs @param {User} user @param {number} tenant */
function library(docs, user, tenant) {
  return html`
    ${reaiCard({ title: 'Add the completed DMP form', eyebrow: 'FINANCIAL YEAR 2026', body: html`
      <p>Use the official workbook for the year ending 31 December 2026. Complete all applicable tabs and export them as a single unsigned PDF with Information first. Keep the matching Excel file for submission.</p>
      <form class="stack-sm" action="${path}" method="post" enctype="multipart/form-data">
        <input type="hidden" name="company" value="${tenant}">
        <input type="hidden" name="sender" value="${user.email}">
        <div class="mapping-grid">
          <div class="field"><label for="licence">Pharmacy licence (AK-ID)</label>
            <input id="licence" name="licence" type="text" placeholder="0000-000" required pattern="[0-9]{4}-[0-9]{3}"></div>
          <div class="field"><label for="file">Official FY2026 PDF · up to 8 MB</label>
            <input id="file" name="file" type="file" accept="application/pdf,.pdf" required style="max-width:100%"></div>
        </div>
        <div><button type="submit" class="button primary">Save to ReAI for review</button></div>
        <p class="muted-note">This stores the PDF in the selected company’s Documents. Signing and email require a separate confirmation.</p>
      </form>` })}
    ${docs.length > 0 && reaiCard({ title: 'Reports in ReAI', body: html`
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Licence</th><th>Uploaded · Oslo</th><th>Signing</th></tr></thead>
        <tbody>${docs.map(doc => html`<tr><td><a href="${link(doc)}">${filename.exec(doc.filename)?.[1]}</a></td>
          <td>${oslo(doc.createdAt)}</td><td><a href="${link(doc)}">${doc.signingStatus === 'not_requested' ? 'Review PDF' : 'Check signatures'}</a></td></tr>`)}</tbody>
      </table></div>` })}
    ${reaiCallout({ title: 'Who signs?', body: html`Only the licence holder or an authorised representative should sign using their own ReAI account. ReAI records electronic signatures and stamps the PDF with signer emails and times after the auditor signs. This workflow does not provide BankID or a certificate-based PDF signature. Confirm acceptance with the auditor before use.` })}
  `;
}

/** @param {Env} env @param {Connection} connection @param {Document[]} docs @param {FormData} form */
async function upload(env, connection, docs, form) {
  const licence = String(form.get('licence') ?? '');
  const file = form.get('file');
  if (!/^\d{4}-\d{3}$/.test(licence) || !(file instanceof File) || !file.size || file.size > maxBytes) {
    throw new HttpError(400, 'Enter a licence in the format 0000-000 and select a PDF up to 8 MB.');
  }
  const bytes = await file.arrayBuffer();
  const text = new TextDecoder('latin1').decode(bytes);
  if (!text.startsWith('%PDF-') || !text.slice(-1024).includes('%%EOF') ||
      /\/(?:Encrypt|ByteRange|JavaScript|Launch|EmbeddedFile)\b/.test(text)) {
    throw new HttpError(400, 'Use an unsigned PDF exported directly from the completed workbook without encryption or attachments.');
  }
  const hash = (await digest(bytes)).slice(0, 32);
  const existing = docs.find(d => d.filename.endsWith('-' + hash + '.pdf'));
  if (existing) {
    if (filename.exec(existing.filename)?.[1] !== licence) throw new HttpError(409, 'This PDF already belongs to another licence. Verify the file and AK-ID.');
    return existing;
  }
  const data = new FormData();
  data.append('files', new Blob([bytes], { type: 'application/pdf' }), `DMP-2026-${licence}-${hash}.pdf`);
  /** @type {Document[]} */
  const created = await reaiRequest(env, '/api/documents', { ...connection, method: 'POST', form: data });
  const doc = created[0];
  if (!doc || doc.filename !== `DMP-2026-${licence}-${hash}.pdf`) throw new HttpError(502, 'Check the saved file in ReAI Documents before uploading again.');
  return doc;
}

/** @param {Document} doc @param {User} user @param {number} tenant @param {string} fingerprint */
function consent(doc, user, tenant, fingerprint) {
  return reaiCard({ title: 'Licence holder approval', body: html`
    <p>Download and review the stored PDF before signing. When you confirm, ReAI records your electronic signature as <strong>${user.name} (${user.email})</strong> immediately and emails the auditor a personal signing link. ReAI emails both signers the completed PDF.</p>
    <form class="stack-sm" style="overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)" action="${link(doc)}" method="post">
      <input type="hidden" name="company" value="${tenant}">
      <input type="hidden" name="sender" value="${user.email}">
      <input type="hidden" name="fingerprint" value="${fingerprint}">
      <div class="field"><label for="auditor">Auditor’s email address</label>
        <input id="auditor" type="email" autocomplete="off" style="min-width:0;max-width:32rem;border:1px solid var(--r-line);border-radius:10px;font:inherit;padding:9px 12px" name="auditor" required maxlength="254"></div>
      <label><input type="checkbox" name="approve" value="yes" required>
        I am authorised to sign for this licence holder. I have reviewed this PDF, including page one, and confirm it matches the completed official FY2026 workbook.</label>
      <div><button type="submit" class="button primary">Sign and email auditor</button></div>
    </form>` });
}

/** @param {Signing} signing */
function status(signing) {
  const signers = signing.signRequests;
  const complete = signing.signingStatus === 'signed' && signers.length === 2
    && signers.every(s => s.signedAt)
    && signers.some(s => s.status === 'signed_automatically')
    && signers.some(s => s.status === 'signed')
    && new Set(signers.map(s => s.signerEmail.toLowerCase())).size === 2;
  const failed = signers.some(s => !s.signedAt && !s.emailSentAt);
  const pending = signing.signingStatus === 'pending' && signers.length === 2
    && signers.some(s => s.status === 'signed_automatically' && s.signedAt)
    && signers.some(s => s.status === 'pending' && s.emailSentAt);
  return reaiCard({ title: 'Signature record', badge: reaiBadge({
    text: complete ? 'Both signed' : pending ? 'Awaiting auditor' : 'Check in ReAI',
    tone: complete ? 'success' : 'warn',
  }), body: html`
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Signer</th><th>Activity · Oslo</th></tr></thead>
      <tbody>${signers.map(s => html`<tr><td>${s.signerEmail}</td><td>${s.signedAt ?
        (s.status === 'signed_automatically' ? 'Signed automatically ' : 'Signed ') + oslo(s.signedAt) :
        s.emailSentAt ? 'Invitation sent ' + oslo(s.emailSentAt) : 'Email not sent'}</td></tr>`)}</tbody>
    </table></div>
    ${complete ? html`<p>Download the PDF and verify both signatures on page one. Submit the verified PDF and matching Excel workbook together following DMP’s instructions.</p>` :
      pending ? html`<p>Return here after the auditor signs to download the completed report.</p>` :
      reaiCallout({ tone: 'warn', body: failed ? 'Email delivery was not confirmed. Check the address and resend from ReAI Documents. Do not sign again.' : 'Verify the licence holder and auditor in ReAI Documents before using this file.' })}
  ` });
}

/**
 * @param {Request} request @param {Env} env @param {Connection} connection
 * @param {string} company @param {(heading:string, body:import('../../lib/html.js').HtmlValue, subtitle:string)=>Response} page
 */
export async function signingPage(request, env, connection, company, page) {
  const url = new URL(request.url);
  const file = url.searchParams.get('file');
  const post = request.method === 'POST';
  if (post) {
    if (Number(request.headers.get('content-length')) > maxBytes + 32768) throw new HttpError(413, 'Choose a PDF up to 8 MB.');
  }
  /** @type {User} */
  const user = await reaiRequest(env, '/api/me', { token: connection.token });
  const form = post ? await request.formData() : null;
  if (form && (form.get('company') !== String(connection.tenantId) || form.get('sender') !== user.email)) {
    throw new HttpError(409, 'The company or signer changed. Open the report and review it again.');
  }
  /** @type {Document[]} */
  const documents = await reaiAll(env, '/api/documents', connection);
  const docs = documents.filter(d => !d.archived && !d.agreementId && filename.test(d.filename));
  if (!file) {
    if (!form) return page('Annual report signatures', library(docs, user, connection.tenantId), company);
    const uploaded = await upload(env, connection, docs, form);
    return redirect(uploaded, url);
  }
  const doc = docs.find(d => d.filename === file);
  if (!doc || docs.filter(d => d.filename === file).length !== 1) {
    throw new HttpError(409, 'The report is unavailable or duplicated. Check the selected company and ReAI Documents.');
  }
  /** @type {Signing} */
  const signing = await reaiRequest(env, `/api/documents/${doc.id}/sign-requests`, connection);
  if (signing.documentId !== doc.id) throw new HttpError(409, 'Check the document in ReAI.');
  const started = signing.signRequests.length > 0 || signing.signingStatus !== 'not_requested';
  if (doc.signingStatus !== signing.signingStatus) throw new HttpError(409, 'The signing status changed. Refresh the report.');
  const download = !post && url.searchParams.has('download');
  const bytes = download || !started ? await pdf(env, connection, doc) : null;
  if (bytes && signing.signingStatus === 'signed' && file.endsWith('-' + (await digest(bytes)).slice(0, 32) + '.pdf')) {
    throw new HttpError(409, 'The stored PDF is identical to the unsigned upload. Contact support before filing.');
  }
  if (download && bytes) return new Response(bytes, { headers: {
    'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${doc.filename}"`,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  } });
  const fingerprint = bytes ? await digest(bytes) : '';
  if (form) {
    if (!started) {
      const auditor = String(form.get('auditor') || '').trim().toLowerCase();
      if (form.get('approve') !== 'yes' || !fingerprint || form.get('fingerprint') !== fingerprint) {
        throw new HttpError(409, 'Review the current PDF and confirm your authority to sign.');
      }
      if (!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(auditor) || auditor.length > 254 || auditor === user.email.trim().toLowerCase()) {
        throw new HttpError(400, 'Enter a separate email address for the auditor.');
      }
      await reaiRequest(env, `/api/documents/${doc.id}/sign-requests`, {
        ...connection, method: 'POST', body: { signerEmails: [auditor], signOnBehalf: true },
      });
    }
    // Always read persisted signer and delivery status, including after a repeated form submission.
    return redirect(doc, url);
  }
  return page('Annual report signatures', html`
    ${reaiCard({ title: 'Licence ' + filename.exec(file)?.[1], eyebrow: 'UPLOADED ' + oslo(doc.createdAt), body: html`
      <div class="inline-row">
        <a class="button secondary" href="${link(doc)}&download=1">Download PDF</a>
        ${started && html`<a href="${link(doc)}">Refresh status</a>`}
        <a href="${path}">All reports</a>
      </div>` })}
    ${started ? status(signing) : consent(doc, user, connection.tenantId, fingerprint)}
  `, company);
}
