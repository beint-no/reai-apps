// @ts-check
import { html, htmlResponse } from '../../lib/html.js';

// Keep this page independent of the account session, HTMX and all other application scripts.
export function certificatePage() {
  return htmlResponse(html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; form-action 'none'; base-uri 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="description" content="Sign the official 2026 DMP report locally with your own certificate and pass it to your auditor.">
  <meta name="robots" content="noindex">
  <title>Sign the DMP report · ReAI Apps</title>
  <link rel="stylesheet" href="/app/shared/tokens.css">
  <link rel="stylesheet" href="/app/shared/app.css">
  <script type="module" src="/app/shared/vendor/dmp-certificate.js"></script>
</head>
<body>
  <main class="app-main wrap" data-dmp-certificate>
    <a href="/app/dmp/">← Pharmacy reporting</a>
    <section class="app-intro">
      <p class="eyebrow">DMP · FINANCIAL YEAR 2026</p>
      <h1>Sign in your browser</h1>
      <p class="lead">Use your own signing certificate as the licence holder’s representative. Your PDF, certificate file and password stay on this device.</p>
    </section>
    <section class="stack-sm">
      <h2>Sign page one</h2>
      <p>Export the completed official workbook with Information first and leave the bottom 12 mm blank. Check the PDF and your authority to sign. Use a trusted device and a personal PKCS#12 file approved for document signing.</p>
      <form class="stack-sm" autocomplete="off">
        <div class="field"><label for="report">Unsigned FY2026 PDF · up to 8 MB</label>
          <input type="file" id="report" accept=".pdf,application/pdf" required></div>
        <div class="field"><label for="certificate">Personal certificate (.p12 or .pfx)</label>
          <input type="file" id="certificate" accept=".p12,.pfx" required></div>
        <div class="field"><label for="password">Certificate password</label>
          <input type="password" id="password" autocomplete="off"></div>
        <label><input type="checkbox" required id="authority">
          I am authorised to sign for this licence holder. I have reviewed the entire PDF and confirm it matches the official 2026 workbook.</label>
        <div><button type="submit" class="button primary" disabled>Sign and download PDF</button></div>
        <p id="outcome">Loading local signing tools…</p>
      </form>
    </section>
    <section class="stack-sm">
      <h2>Send the signed copy to your auditor</h2>
      <p>Check page one and validate the signature and certificate trust in your PDF reader. Ask the auditor to add their own signature on page one without printing or re-exporting the PDF. Verify both signatures before submitting the PDF and Excel file to DMP.</p>
      <p>This creates a basic PAdES signature using your device clock. It does not check certificate trust or revocation. Confirm the method with your auditor.</p>
      <a href="/app/dmp/sign">Use ReAI and email the auditor instead →</a>
    </section>
  </main>
</body>
</html>`);
}
