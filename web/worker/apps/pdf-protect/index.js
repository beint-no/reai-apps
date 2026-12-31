// @ts-check
import { appShell } from '../../lib/ui.js';
import { html, htmlResponse } from '../../lib/html.js';

const path = '/app/pdf-protect/';
const title = 'Protect a PDF with a password';
const description = 'Add strong password protection to a PDF in your browser. Your file stays on your device.';

/** @returns {Response} */
export function handle() {
  return htmlResponse(appShell({
    title,
    description,
    activePath: path,
    extraStyles: ['/app/shared/pdf-protect.css'],
    body: html`
      <section class="pdf-tool">
        <div>
          <p class="eyebrow">LOCAL PDF TOOL</p>
          <h1>${title}</h1>
          <p class="lead">Add AES-256 password protection without uploading the document. The file and password stay in this browser tab.</p>
        </div>
        <form class="pdf-card" data-pdf-protect>
          <h2>Choose a PDF</h2>
          <div class="pdf-file-picker">
            <label class="pdf-label" for="pdf-file">PDF file · up to 25 MB</label>
            <input id="pdf-file" type="file" accept="application/pdf,.pdf" required>
            <p class="pdf-file-details" id="pdf-file-details"></p>
          </div>
          <div class="pdf-field">
            <label for="pdf-password">Password to open the PDF</label>
            <input id="pdf-password" type="password" autocomplete="new-password" minlength="8" required>
          </div>
          <div class="pdf-field">
            <label for="pdf-password-confirm">Confirm password</label>
            <input id="pdf-password-confirm" type="password" autocomplete="new-password" minlength="8" required>
          </div>
          <div class="pdf-password-actions">
            <button class="button quiet small" id="pdf-generate-password" type="button">Generate a strong password</button>
            <label class="pdf-checkbox"><input id="pdf-show-password" type="checkbox"> Show password</label>
          </div>
          <div class="pdf-actions">
            <button class="button primary" type="submit">Protect and download PDF</button>
            <p class="pdf-status" id="pdf-status"></p>
          </div>
        </form>
        <div class="pdf-note">
          <p><strong>Privacy first.</strong> Processing happens locally in your browser. Send the password through a separate channel from the PDF.</p>
        </div>
        <div class="pdf-prose">
          <h2>Before you send the file</h2>
          <ul>
            <li>Keep the original PDF until the recipient confirms that the protected copy opens.</li>
            <li>Use a long password and share it separately from the document.</li>
            <li>Signed or already password-protected PDFs are not changed by this tool.</li>
            <li>Printing and copying restrictions depend on the PDF reader. The open password protects access to the document.</li>
          </ul>
        </div>
      </section>
      <script type="module" src="/app/shared/vendor/pdf-protect.js"></script>
    `,
  }));
}
