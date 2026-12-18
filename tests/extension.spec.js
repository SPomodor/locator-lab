import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

let context;
let extensionId;

test.before(async () => {
  const extensionPath = resolve('extension');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    timeout: 15000,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    viewport: { width: 1500, height: 1100 },
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
  extensionId = new URL(worker.url()).host;
});
test.after(async () => { await context?.close(); });

// The panel deliberately uses a closed shadow root to keep page code outside its
// UI. CDP can inspect that root without weakening production encapsulation.
async function inspectPanel(page, selector, operation = 'text') {
  const session = await context.newCDPSession(page);
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    function find(node) {
      if (node.attributes?.includes('data-locator-lab-root')) return node;
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) {
        const match = find(child);
        if (match) return match;
      }
    }
    const host = find(root);
    if (!host) return null;
    const { object } = await session.send('DOM.resolveNode', { backendNodeId: host.shadowRoots[0].backendNodeId });
    const { result, exceptionDetails } = await session.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function(selector, operation) {
        const node = this.querySelector(selector);
        if (!node) return null;
        if (operation === 'click') { node.click(); return true; }
        if (operation === 'value') return node.value;
        if (operation === 'count') return this.querySelectorAll(selector).length;
        if (operation === 'rect') { const r = node.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height }; }
        return node.textContent;
      }`,
      arguments: [{ value: selector }, { value: operation }],
      returnByValue: true, userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result.value;
  } finally { await session.detach(); }
}

async function waitForPanelText(page, selector, expected) {
  const deadline = Date.now() + 3000;
  let value;
  do {
    value = await inspectPanel(page, selector);
    if (expected.test(value || '')) return value;
    await setTimeout(25);
  } while (Date.now() < deadline);
  assert.match(value || '', expected);
}

test('packaged extension mounts, selects safely, copies, navigates history and reopens', async () => {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`chrome-extension://${extensionId}/demo.html?inspect=1`);
    await page.waitForSelector('[data-locator-lab-root]');
    assert.match(await inspectPanel(page, '.pick-button'), /Выбирайте элемент/);
    const button = page.locator('[data-testid="create-account"]');
    await button.click();
    assert.equal(await button.getAttribute('data-clicked'), null, 'picker intercepts page action');
    assert.match(await inspectPanel(page, '.selection'), /Создать аккаунт/);
    assert.equal(await inspectPanel(page, '.candidate.best code'), '[data-testid="create-account"]');
    assert.ok(await inspectPanel(page, '.candidate', 'count') >= 2);

    const expected = await inspectPanel(page, '.candidate.best code');
    await inspectPanel(page, '.candidate.best [data-copy]', 'click');
    await waitForPanelText(page, '.toast', /скопирован/);
    // Chromium treats chrome-extension: as an opaque origin for read permission.
    // Read back the actual clipboard from a separate, intercepted secure page.
    const reader = await context.newPage();
    try {
      await reader.route('https://clipboard.locator.test/', route => route.fulfill({ body: '<title>Clipboard verification</title>', contentType: 'text/html' }));
      await context.grantPermissions(['clipboard-read'], { origin: 'https://clipboard.locator.test' });
      await reader.goto('https://clipboard.locator.test/');
      assert.equal(await reader.evaluate(() => navigator.clipboard.readText()), expected);
    } finally { await reader.close(); }
    await page.bringToFront();

    await inspectPanel(page, '[data-tab="element"]', 'click');
    assert.match(await inspectPanel(page, '.attributes'), /data-testid/);
    await inspectPanel(page, '[data-tab="history"]', 'click');
    assert.equal(await inspectPanel(page, '.history-item', 'count'), 1);
    await inspectPanel(page, '.history-item', 'click');
    assert.match(await inspectPanel(page, '.selection'), /Создать аккаунт/);

    await inspectPanel(page, '[data-action="pick"]', 'click');
    await page.keyboard.press('Escape');
    assert.match(await inspectPanel(page, '.pick-button'), /Выбрать элемент/);
    assert.equal(await page.locator('[data-locator-lab-root]').count(), 1, 'first Escape cancels picking');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-locator-lab-root]').count(), 0, 'second Escape closes inspector');

    const worker = context.serviceWorkers()[0];
    await worker.evaluate(() => chrome.runtime.sendMessage({ type: 'LOCATOR_LAB_TOGGLE' }));
    await page.waitForSelector('[data-locator-lab-root]');
    assert.match(await inspectPanel(page, '.pick-button'), /Выбирайте элемент/);
    assert.equal(errors.length, 0, errors.join('\n'));
  } finally { await page.close(); }
});

test('popup validates and persists settings and handles restricted pages', async () => {
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const attribute = page.locator('#test-id');
    await attribute.fill('bad attribute');
    await attribute.blur();
    await page.waitForFunction(() => !document.querySelector('#status').hidden);
    assert.match(await page.locator('#status').textContent(), /корректное имя/);
    await attribute.fill('data-qa');
    await attribute.blur();
    await page.waitForFunction(() => document.querySelector('#saved').textContent === '✓');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#test-id').value === 'data-qa');
    await page.locator('#start').click();
    await page.waitForFunction(() => !document.querySelector('#status').hidden);
    assert.match(await page.locator('#status').textContent(), /браузер запрещает/);
    assert.equal(await page.locator('#start').isDisabled(), false);
    await page.evaluate(() => chrome.storage.local.set({ testIdAttribute: 'data-testid' }));
  } finally { await page.close(); }
});

test('manifest grants temporary tab access without permanent website permissions', async () => {
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.commands['toggle-picker'].suggested_key.default, 'Alt+Shift+L');
});

