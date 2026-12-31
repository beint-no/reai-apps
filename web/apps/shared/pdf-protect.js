// @ts-check

const form = /** @type {HTMLFormElement} */ (document.querySelector('[data-pdf-protect]'));
const fileInput = /** @type {HTMLInputElement} */ (document.getElementById('pdf-file'));
const passwordInput = /** @type {HTMLInputElement} */ (document.getElementById('pdf-password'));
const confirmationInput = /** @type {HTMLInputElement} */ (document.getElementById('pdf-password-confirm'));
const showPassword = /** @type {HTMLInputElement} */ (document.getElementById('pdf-show-password'));
const generateButton = /** @type {HTMLButtonElement} */ (document.getElementById('pdf-generate-password'));
const submitButton = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
const outcome = /** @type {HTMLElement} */ (document.getElementById('pdf-status'));
const fileDetails = /** @type {HTMLElement} */ (document.getElementById('pdf-file-details'));

const maxBytes = 25 * 1024 * 1024;
const passwordAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
let worker = createWorker();

function createWorker() {
  const instance = new Worker('/app/shared/vendor/pdf-protect-worker.js', { type: 'module' });
  instance.addEventListener('error', () => {
    outcome.textContent = 'The local PDF tool stopped. Reload this page and try again.';
    submitButton.disabled = false;
  });
  return instance;
}

/** @param {number} bytes */
function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** @param {File|undefined} file */
function validFile(file) {
  if (!file || !file.size || file.size > maxBytes) return false;
  return /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
}

function updateFileDetails() {
  const file = fileInput.files?.[0];
  if (!file) {
    fileDetails.textContent = '';
    return;
  }
  fileDetails.textContent = validFile(file)
    ? `${file.name} · ${formatBytes(file.size)}`
    : 'Choose a PDF up to 25 MB.';
}

function randomPassword() {
  const values = new Uint8Array(16);
  crypto.getRandomValues(values);
  return Array.from(values, value => passwordAlphabet[value % passwordAlphabet.length]).join('');
}

/** @param {boolean} busy */
function setBusy(busy) {
  submitButton.disabled = busy;
  generateButton.disabled = busy;
  fileInput.disabled = busy;
  passwordInput.disabled = busy;
  confirmationInput.disabled = busy;
  showPassword.disabled = busy;
}

/** @param {ArrayBuffer} bytes @param {File} file */
function download(bytes, file) {
  const base = file.name.replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'document';
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${base}-password-protected.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

fileInput.addEventListener('change', updateFileDetails);
showPassword.addEventListener('change', () => {
  const type = showPassword.checked ? 'text' : 'password';
  passwordInput.type = type;
  confirmationInput.type = type;
});
generateButton.addEventListener('click', () => {
  const password = randomPassword();
  passwordInput.value = password;
  confirmationInput.value = password;
  passwordInput.type = 'text';
  confirmationInput.type = 'text';
  showPassword.checked = true;
  passwordInput.focus();
  outcome.textContent = 'Generated a password. Save it in a password manager before downloading.';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const file = fileInput.files?.[0];
  if (!validFile(file)) {
    outcome.textContent = 'Choose a PDF up to 25 MB.';
    return;
  }
  if (passwordInput.value.length < 8) {
    outcome.textContent = 'Use a password with at least 8 characters.';
    passwordInput.focus();
    return;
  }
  if (passwordInput.value !== confirmationInput.value) {
    outcome.textContent = 'The passwords do not match.';
    confirmationInput.focus();
    return;
  }
  setBusy(true);
  outcome.textContent = 'Protecting the PDF locally…';
  if (!file) return;
  const buffer = await file.arrayBuffer();
  const result = await new Promise(/** @param {(value: {ok?: boolean, bytes?: ArrayBuffer, message?: string}) => void} resolve */ (resolve) => {
    /** @param {MessageEvent<{ok?: boolean, bytes?: ArrayBuffer, message?: string}>} event */
    const onMessage = event => {
      worker.removeEventListener('message', onMessage);
      resolve(event.data);
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage({ buffer, password: passwordInput.value }, [buffer]);
  });
  if (result?.ok && result.bytes instanceof ArrayBuffer) {
    download(result.bytes, file);
    form.reset();
    updateFileDetails();
    outcome.textContent = 'Downloaded the protected PDF. Send the password separately.';
  } else {
    outcome.textContent = typeof result?.message === 'string'
      ? result.message
      : 'Could not protect this PDF. Try saving it again in your PDF reader.';
  }
  passwordInput.value = '';
  confirmationInput.value = '';
  showPassword.checked = false;
  passwordInput.type = 'password';
  confirmationInput.type = 'password';
  setBusy(false);
});

outcome.textContent = 'Your file stays in this browser tab.';
