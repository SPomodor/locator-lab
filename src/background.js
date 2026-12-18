import { extensionAPI as chrome } from './browser-api.js';

const RESTRICTED_MESSAGE = 'На этой странице браузер запрещает расширения. Откройте обычный сайт (http или https) и попробуйте снова.';

async function launchPicker(tabId) {
  const tab = tabId ? await chrome.tabs.get(tabId) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) throw new Error('Активная вкладка не найдена.');
  if (tab.url && !/^(https?:|file:)/i.test(tab.url)) throw new Error(RESTRICTED_MESSAGE);
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'LOCATOR_LAB_TOGGLE' }, { frameId: 0 });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Locator Lab' });
  } catch (error) {
    if (/cannot access|cannot be scripted|missing host permission|extensions gallery|not allowed/i.test(String(error?.message))) {
      throw new Error(RESTRICTED_MESSAGE);
    }
    throw new Error('Не удалось открыть инспектор. Обновите страницу и попробуйте снова.');
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'START_PICKER') return;
  launchPicker().then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'toggle-picker') return;
  launchPicker(tab?.id).catch(async error => {
    if (!tab?.id) return;
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#a64040' });
    await chrome.action.setTitle({ tabId: tab.id, title: error.message });
  });
});
