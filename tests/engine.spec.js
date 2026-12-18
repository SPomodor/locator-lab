import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'esbuild';

let browser;
let engineSource;
test.before(async () => {
  const bundled = await build({ entryPoints: ['src/engine.js'], bundle: true, write: false, format: 'iife', globalName: 'LocatorEngine' });
  engineSource = bundled.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
test.after(async () => { await browser?.close(); });

async function fixture(html, run) {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await page.addScriptTag({ content: engineSource });
    await run(page);
  } finally { await page.close(); }
}

async function analyze(page, selector, options) {
  return page.evaluate(({ selector, options }) => LocatorEngine.analyzeElement(document.querySelector(selector), options), { selector, options });
}

async function validateCandidates(page, selector, result) {
  const target = page.locator(selector);
  for (const candidate of result.candidates) {
    const locator = page.locator(candidate.selector);
    assert.equal(candidate.code, candidate.selector, 'display and clipboard contain only the selector');
    assert.equal(/^(page\.|getBy|get_by)/.test(candidate.selector), false);
    assert.equal(await locator.count(), candidate.count, `${candidate.code}: count agrees with Playwright`);
    assert.equal(candidate.unique, candidate.count === 1, candidate.code);
    if (candidate.unique) assert.equal(await locator.evaluate((element, target) => element === target, await target.elementHandle()), true, candidate.code);
  }
}

test('ranks raw test selectors above structural selectors', async () => {
  await fixture('<main><button data-testid="checkout" id="checkout-button"><span>Оформить заказ</span></button></main>', async page => {
    const result = await analyze(page, 'button');
    assert.equal(result.role, 'button');
    assert.equal(result.name, 'Оформить заказ');
    assert.equal(result.candidates[0].kind, 'testid');
    assert.equal(result.candidates[0].selector, '[data-testid="checkout"]');
    assert.ok(result.candidates.some(candidate => candidate.kind === 'has-text' && candidate.unique));
    await validateCandidates(page, 'button', result);
  });
});

test('resolves repeated buttons through a named ancestor without positional guessing', async () => {
  await fixture('<section aria-label="Основной заказ"><button id="first">Удалить</button></section><section aria-label="Архив"><button>Удалить</button></section>', async page => {
    const result = await analyze(page, '#first');
    const role = result.candidates.find(candidate => candidate.kind === 'has-text');
    assert.equal(role.count, 2);
    assert.equal(role.unique, false);
    const scoped = result.candidates.find(candidate => candidate.kind === 'scoped');
    assert.ok(scoped);
    assert.equal(scoped.unique, true);
    assert.match(scoped.code, /Основной заказ/);
    await validateCandidates(page, '#first', result);
  });
});

test('handles labels, placeholders, quotes and escaping using executable locators', async () => {
  await fixture('<label for="user:name">Ваш email</label><input id="user:name" placeholder="name@example.com" name="email"><button aria-label="He said &quot;go&quot;">Run</button>', async page => {
    const field = await analyze(page, 'input');
    assert.ok(field.candidates.some(candidate => candidate.selector.startsWith('#')));
    assert.ok(field.candidates.some(candidate => candidate.kind === 'placeholder'));
    await validateCandidates(page, 'input', field);
    await validateCandidates(page, 'button', await analyze(page, 'button'));
  });
});

test('attribute selectors target the element rather than its associated label', async () => {
  await fixture('<label for="field">Save</label><input id="field"><button aria-labelledby="caption" id="target">Run</button><span id="caption">Save</span>', async page => {
    const result = await analyze(page, '#target');
    await validateCandidates(page, '#target', result);
    assert.equal(result.candidates.find(candidate => candidate.selector === '#target').unique, true);
  });
});

test('custom test attributes generate self-contained CSS with no runner configuration', async () => {
  await fixture('<button data-qa="order:pay">Pay</button>', async page => {
    const result = await analyze(page, 'button', { testIdAttribute: 'data-qa' });
    assert.match(result.candidates[0].code, /^\[data-qa=/);
    await validateCandidates(page, 'button', result);
  });
});

test('CSS attribute strings escape whitespace, backslashes and quotes', async () => {
  await fixture('<button>Pay</button>', async page => {
    await page.locator('button').evaluate(element => element.setAttribute('data-qa', 'a"b\\c\nnext'));
    const result = await analyze(page, 'button', { testIdAttribute: 'data-qa' });
    assert.ok(result.candidates.some(candidate => candidate.kind === 'testid'));
    await validateCandidates(page, 'button', result);
  });
});

test('detects unstable IDs and never derives selectors from a password value', async () => {
  await fixture('<input type="password" id="react-123456" value="private-secret" placeholder="Password">', async page => {
    const result = await analyze(page, 'input');
    const id = result.candidates.find(candidate => candidate.selector?.startsWith('#'));
    assert.ok(id.score < 60);
    assert.ok(id.warnings.some(warning => warning.includes('сгенерированный')));
    assert.equal(JSON.stringify(result).includes('private-secret'), false);
    await validateCandidates(page, 'input', result);
  });
});

test('counts text selectors across open shadow roots and the light DOM', async () => {
  await fixture('<button id="light">Save</button><div id="host"></div>', async page => {
    await page.evaluate(() => { document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<button data-testid="shadow-save">Save</button>'; });
    const result = await page.evaluate(() => LocatorEngine.analyzeElement(document.querySelector('#host').shadowRoot.querySelector('button')));
    assert.equal(result.candidates.find(candidate => candidate.kind === 'has-text').count, 2);
    await validateCandidates(page, '#host button', result);
  });
});

test('hidden elements retain correct selector counts', async () => {
  await fixture('<button hidden id="hidden">Save</button><button>Save</button>', async page => {
    const result = await analyze(page, '#hidden');
    assert.equal(result.candidates.find(candidate => candidate.kind === 'has-text').count, 2);
    await validateCandidates(page, '#hidden', result);
  });
});

test('text locators use the smallest matching element', async () => {
  await fixture('<div id="outer"><span id="inner">Hello world</span></div>', async page => {
    const outer = await analyze(page, '#outer');
    assert.equal(outer.candidates.some(candidate => candidate.kind === 'text'), false);
    const inner = await analyze(page, '#inner');
    assert.ok(inner.candidates.some(candidate => candidate.kind === 'text'));
    await validateCandidates(page, '#inner', inner);
  });
});

test('text normalization preserves spaces between nested nodes and excludes scripts', async () => {
  await fixture('<button>Hello <b>world</b> !<script>private-script</script><style>.x{color:red}</style></button>', async page => {
    const result = await analyze(page, 'button');
    assert.equal(result.text, 'Hello world !');
    assert.ok(result.candidates.some(candidate => candidate.kind === 'has-text'));
    assert.equal(JSON.stringify(result).includes('private-script'), false);
    await validateCandidates(page, 'button', result);
  });
});

test('analysis caches do not survive DOM edits', async () => {
  await fixture('<button id="original">Save</button>', async page => {
    const first = await analyze(page, '#original');
    assert.equal(first.candidates.find(candidate => candidate.kind === 'has-text').count, 1);
    await page.evaluate(() => { const host = document.createElement('div'); document.body.append(host); host.attachShadow({ mode: 'open' }).innerHTML = '<button>Save</button>'; });
    const next = await analyze(page, '#original');
    assert.equal(next.candidates.find(candidate => candidate.kind === 'has-text').count, 2);
    await validateCandidates(page, '#original', next);
  });
});

test('generated secondary test attributes receive a lower reliability score', async () => {
  await fixture('<button data-qa="react-123456">Save</button>', async page => {
    const result = await analyze(page, 'button');
    const dynamic = result.candidates.find(candidate => candidate.label === 'data-qa');
    assert.ok(dynamic.score < 75);
    assert.ok(dynamic.warnings.some(warning => warning.includes('Динамическое')));
    await validateCandidates(page, 'button', result);
  });
});

test('a unique shadow host can scope a duplicated text selector', async () => {
  await fixture('<button>Save</button><div id="host"></div>', async page => {
    await page.evaluate(() => { document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<button>Save</button>'; });
    const result = await page.evaluate(() => LocatorEngine.analyzeElement(document.querySelector('#host').shadowRoot.querySelector('button')));
    assert.ok(result.candidates.some(candidate => candidate.kind === 'scoped' && candidate.unique));
    await validateCandidates(page, '#host button', result);
  });
});

test('generates class and visible selector strings for the editor', async () => {
  await fixture('<button class="submit" hidden>Продолжить</button><button class="submit" id="target">Продолжить</button>', async page => {
    const result=await analyze(page,'#target');
    assert.ok(result.candidates.some(candidate=>candidate.selector==='.submit'));
    assert.ok(result.candidates.some(candidate=>candidate.selector==='.submit:visible'&&candidate.unique));
    assert.ok(result.candidates.some(candidate=>candidate.selector==='button:has-text("Продолжить")'));
    assert.ok(result.candidates.some(candidate=>candidate.selector==='text="Продолжить"'));
    await validateCandidates(page,'#target',result);
  });
});

test('XPath safely handles both quote types in an attribute', async () => {
  await fixture('<button>Продолжить</button>',async page=>{
    await page.locator('button').evaluate(element=>element.setAttribute('data-testid',`part"one'two`));
    const result=await analyze(page,'button');
    assert.ok(result.candidates.some(candidate=>candidate.selector.startsWith('xpath=')&&candidate.selector.includes('concat(')));
    await validateCandidates(page,'button',result);
  });
});

test('raw text selectors preserve quotes and backslashes',async()=>{
  await fixture('<button></button><button>Save as</button>',async page=>{
    await page.locator('button').first().evaluate(element=>element.textContent='Say "go" \\ next');
    const result=await analyze(page,'button');
    assert.ok(result.candidates.some(candidate=>candidate.kind==='text'));
    await validateCandidates(page,'button >> nth=0',result);
  });
});

test('text substring and exact selectors have different verified counts',async()=>{
  await fixture('<button id="target">Save</button><button>Save as</button><button>save</button>',async page=>{
    const result=await analyze(page,'#target');
    assert.equal(result.candidates.find(candidate=>candidate.kind==='has-text').count,3);
    assert.equal(result.candidates.find(candidate=>candidate.kind==='text').count,1);
    await validateCandidates(page,'#target',result);
  });
});

test('XPath is omitted inside shadow roots',async()=>{
  await fixture('<div id="host"></div>',async page=>{
    await page.evaluate(()=>document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<button>Save</button>');
    const result=await page.evaluate(()=>LocatorEngine.analyzeElement(document.querySelector('#host').shadowRoot.querySelector('button')));
    assert.equal(result.candidates.some(candidate=>candidate.kind==='xpath'),false);
    await validateCandidates(page,'#host button',result);
  });
});
