// @ts-check
import { MAX_FILE_BYTES, parseOrder } from './parse.js';

const form = document.querySelector('#edi-upload');
const fileInput = document.querySelector('#edi-file');
const orderInput = document.querySelector('#edi-order');
const message = document.querySelector('#edi-file-error');
const button = document.querySelector('#edi-preview-button');

if (form instanceof HTMLFormElement && fileInput instanceof HTMLInputElement &&
    orderInput instanceof HTMLInputElement && message && button instanceof HTMLButtonElement) {
  button.disabled = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = '';
    const file = fileInput.files?.[0];
    if (!file) return;
    button.disabled = true;
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Choose a file smaller than 256 KB.');
      const bytes = await file.arrayBuffer();
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        if (file.name.toLowerCase().endsWith('.xml')) {
          throw new Error('Save the XML file as UTF-8 and try again.');
        }
        text = new TextDecoder('windows-1252').decode(bytes);
      }
      orderInput.value = JSON.stringify(parseOrder(text));
      form.submit();
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : 'Could not read the file.';
      button.disabled = false;
    }
  });
}

const prompt = document.querySelector('#edi-agent-prompt');
const copyButton = document.querySelector('#edi-copy-prompt');
const copyStatus = document.querySelector('#edi-copy-status');

if (prompt instanceof HTMLTextAreaElement && copyButton instanceof HTMLButtonElement && copyStatus) {
  copyButton.hidden = false;
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(prompt.value);
      copyStatus.textContent = 'Prompt copied.';
    } catch {
      prompt.focus();
      prompt.select();
      copyStatus.textContent = 'Prompt selected. Use your device’s copy command.';
    }
  });
}
