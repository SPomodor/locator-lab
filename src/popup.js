import { extensionAPI as chrome } from './browser-api.js';

const start = document.querySelector('#start');
const testId = document.querySelector('#test-id');
const saved = document.querySelector('#saved');
const status = document.querySelector('#status');
let saveTimer;

function showStatus(message, kind = 'error') {
  status.textContent = message;
  status.dataset.kind = kind;
  status.hidden = false;
}

chrome.storage.local.get({ testIdAttribute: 'data-testid' }).then(settings => {
  testId.value = settings.testIdAttribute;
}).catch(() => showStatus('Не удалось прочитать настройки.'));

async function saveSettings() {
  const attribute = testId.value.trim();
  if (!/^[a-zA-Z_][a-zA-Z0-9_.:-]*$/.test(attribute)) {
    showStatus('Укажите корректное имя HTML-атрибута, например data-testid.');
    return false;
  }
  try {
    await chrome.storage.local.set({ testIdAttribute: attribute });
    saved.textContent = '✓';
    status.hidden = true;
    return true;
  } catch {
    showStatus('Не удалось сохранить настройки.');
    return false;
  }
}

testId.addEventListener('input', () => {
  clearTimeout(saveTimer);
  saved.textContent = '';
  saveTimer = setTimeout(saveSettings, 400);
});
testId.addEventListener('change', saveSettings);

start.addEventListener('click', async () => {
  start.disabled = true;
  clearTimeout(saveTimer);
  if (!await saveSettings()) { start.disabled = false; return; }
  try {
    const result = await chrome.runtime.sendMessage({ type: 'START_PICKER' });
    if (!result?.ok) throw new Error(result?.error || 'Не удалось запустить инспектор.');
    window.close();
  } catch (error) {
    showStatus(error.message);
    start.disabled = false;
  }
});

document.querySelector('#demo').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('demo.html?inspect=1') });
  window.close();
});
