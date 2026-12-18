import assert from 'node:assert/strict';
import { Builder, By, Key, until } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const id='locator-lab@local.tools',uuid='a21e42a0-a4be-45b6-9f22-f76def272710';
const options=new firefox.Options().addArguments('-headless')
  .setPreference('extensions.webextensions.uuids',JSON.stringify({[id]:uuid}))
  .setPreference('dom.events.testing.asyncClipboard',true);
if(process.env.FIREFOX_BINARY)options.setBinary(process.env.FIREFOX_BINARY);
let driver,server;
try{
  const service=new firefox.ServiceBuilder().addArguments('--allow-system-access');
  driver=await new Builder().forBrowser('firefox').setFirefoxOptions(options).setFirefoxService(service).build();
  await driver.manage().setTimeouts({script:10000,pageLoad:15000});
  await driver.manage().window().setRect({width:1280,height:900});
  await driver.installWebExtension(resolve('extension-firefox'),{permanent:false});
  const capabilities=await driver.getCapabilities();
  console.log(`Firefox ${capabilities.get('browserVersion')}: temporary add-on installed`);
  await driver.get(`moz-extension://${uuid}/demo.html?inspect=1`);
  const host=await driver.wait(until.elementLocated(By.css('[data-locator-lab-root]')),10000);
  let root=await host.getShadowRoot();
  const find=selector=>root.findElement(By.css(selector));
  assert.match(await (await find('.pick-button')).getText(),/Выбирайте элемент/);
  const button=await driver.findElement(By.css('[data-testid="create-account"]'));
  await button.click();
  assert.equal(await button.getAttribute('data-clicked'),null);
  const selector=await (await find('.candidate.best code')).getText();
  assert.equal(selector,'[data-testid="create-account"]');
  await (await find('.candidate.best [data-copy]')).click();
  await driver.wait(async()=>/скопирован/.test(await (await find('.toast')).getText()),3000);
  const clipboard=await driver.executeAsyncScript('const done=arguments[arguments.length-1];navigator.clipboard.readText().then(done,error=>done({error:error.message}));');
  assert.equal(clipboard,selector);
  await (await find('[data-tab="history"]')).click();
  assert.equal((await root.findElements(By.css('.history-item'))).length,1);
  await (await find('.history-item')).click();
  await (await find('[data-action="pick"]')).click();
  await driver.actions().sendKeys(Key.ESCAPE).perform();
  assert.match(await (await find('.pick-button')).getText(),/Выбрать элемент/);
  await driver.actions().sendKeys(Key.ESCAPE).perform();
  assert.equal((await driver.findElements(By.css('[data-locator-lab-root]'))).length,0);
  console.log('PASS: selection, exact selector, real clipboard, history and Escape');

  await driver.get(`moz-extension://${uuid}/popup.html`);
  const field=await driver.findElement(By.id('test-id'));
  await field.clear();await field.sendKeys('data-qa',Key.TAB);
  await driver.wait(async()=>(await driver.findElement(By.id('saved')).getText())==='✓',3000);
  await driver.navigate().refresh();
  await driver.wait(async()=>(await driver.findElement(By.id('test-id')).getAttribute('value'))==='data-qa',3000);
  await driver.findElement(By.id('start')).click();
  await driver.wait(async()=>/браузер запрещает/.test(await driver.findElement(By.id('status')).getText()),3000);
  await driver.executeAsyncScript('const done=arguments[arguments.length-1];browser.storage.local.set({testIdAttribute:"data-testid"}).then(done);');
  console.log('PASS: saved settings, background messages and restricted-page error');

  server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<button data-testid="checkout" onclick="this.dataset.clicked=true">Checkout</button>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await driver.get(`http://127.0.0.1:${server.address().port}/`);
  const websiteHandle=await driver.getWindowHandle();
  // WebDriver key events do not activate browser shortcuts in headless Firefox.
  // Grant activeTab in this isolated test profile, then exercise the real popup
  // message, background script and scripting injection without host_permissions.
  await driver.setContext('chrome');
  await driver.executeScript('WebExtensionPolicy.getByID(arguments[0]).extension.tabManager.addActiveTabPermission(gBrowser.selectedTab);',id);
  await driver.setContext('content');
  await driver.switchTo().newWindow('tab');
  await driver.get(`moz-extension://${uuid}/popup.html`);
  const launch=await driver.executeAsyncScript(`const done=arguments[arguments.length-1];
    browser.tabs.query({}).then(tabs=>{const tab=tabs.find(tab=>tab.url?.startsWith('http://127.0.0.1:'));
      return browser.tabs.update(tab.id,{active:true});}).then(()=>browser.runtime.sendMessage({type:'START_PICKER'})).then(done,error=>done({error:error.message}));`);
  assert.equal(launch?.ok,true,JSON.stringify(launch));
  await driver.switchTo().window(websiteHandle);
  const pageHost=await driver.wait(until.elementLocated(By.css('[data-locator-lab-root]')),5000);
  root=await pageHost.getShadowRoot();
  await driver.findElement(By.css('[data-testid="checkout"]')).click();
  assert.equal(await (await find('.candidate.best code')).getText(),'[data-testid="checkout"]');
  assert.equal(await driver.findElement(By.css('button')).getAttribute('data-clicked'),null);
  console.log('PASS: background injects and safely selects on an authorized HTTP page');
  await mkdir('output/firefox',{recursive:true});
  await writeFile('output/firefox/preview.png',Buffer.from(await driver.takeScreenshot(),'base64'));
}finally{
  await driver?.quit();
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
