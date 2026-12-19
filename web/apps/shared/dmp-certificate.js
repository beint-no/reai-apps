// @ts-check
import { PDF, P12Signer } from '@libpdf/core';
import { Certificate } from 'pkijs';

/** @param {string} id */
const input = id => /** @type {HTMLInputElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ (document.querySelector('form'));
const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
const outcome = /** @type {HTMLElement} */ (document.getElementById('outcome'));

form.addEventListener('change', event => {
  if (event.target === input('report') || event.target === input('certificate')) {
    input('authority').checked = false;
    outcome.textContent = '';
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  const controls = form.querySelectorAll('input');
  for (const control of controls) control.disabled = true;
  const file = input('report').files?.[0];
  const certificate = input('certificate').files?.[0];
  const password = input('password');
  let message = 'Select an unsigned PDF up to 8 MB and a personal certificate up to 1 MB.';
  outcome.textContent = 'Signing locally…';
  try {
    if (!file?.size || file.size > 8 * 1024 * 1024 || !certificate?.size || certificate.size > 1024 * 1024) return;
    message = 'Use a fresh unsigned PDF exported directly from the workbook with an unrotated first page.';
    const pdf = await PDF.load(new Uint8Array(await file.arrayBuffer()));
    const page = pdf.getPage(0);
    if (!page || page.rotation || page.width < 440 || page.height < 200 || pdf.isEncrypted || pdf.hasForm()) return;
    message = 'Check your PKCS#12 certificate and password. Use a current personal signing certificate.';
    const key = new Uint8Array(await certificate.arrayBuffer());
    const signer = await P12Signer.create(key, password.value, { buildChain: false }).finally(() => {
      password.value = '';
      key.fill(0);
    });
    const cert = Certificate.fromBER(signer.certificate.slice());
    const now = new Date();
    if (now < cert.notBefore.value || now > cert.notAfter.value) return;
    const name = cert.subject.typesAndValues.find(a => a.type === '2.5.4.3')?.value.valueBlock.value;
    if (typeof name !== 'string' || !name.trim() || name.length > 70 || /[\x00-\x1f\x7f]/.test(name)) return;
    message = 'Could not sign this PDF. Try a direct export or use your usual PDF signing tool.';
    const box = page.getCropBox();
    page.drawText('Apotekkonsesjonær · ' + name, { x: box.x + 20, y: box.y + 20, size: 8 });
    page.drawText('DMP 2026 · ' + now.toISOString().slice(0, 19).replace('T', ' ') + ' UTC', { x: box.x + 20, y: box.y + 10, size: 7 });
    const { bytes, warnings } = await pdf.sign({
      signer, level: 'B-B', fieldName: 'Apotekkonsesjonaer', reason: 'DMP 2026', signingTime: now,
    });
    if (warnings.length) return;
    const download = document.createElement('a');
    download.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
    download.download = 'DMP-2026-signed.pdf';
    download.click();
    setTimeout(() => URL.revokeObjectURL(download.href), 60000);
    form.reset();
    message = 'Signed as ' + name + '. Verify the downloaded copy before sending it to your auditor.';
  } catch {
    // Keep certificate material, passwords and parser errors out of logs and the page.
  } finally {
    outcome.textContent = message;
    password.value = '';
    input('authority').checked = false;
    for (const control of controls) control.disabled = false;
    button.disabled = false;
  }
});
button.disabled = false;
outcome.textContent = '';
