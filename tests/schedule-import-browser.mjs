// Run with node. All URLs are intercepted; Google responses and personnel are synthetic.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {leaveFixture} from './leave-fixture.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({chromium} = require('playwright')); }
catch { ({chromium} = require(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))); }
const site = 'https://portal.example';
const source = new URL('../', import.meta.url);
const owner = 'fixture-owner', overview = 'fixture-overview';
const hash = value => createHash('sha256').update(value).digest('hex');
const config = {clientId:'fixture-client', issuerFingerprint:hash(owner), adminFileFingerprint:hash(overview)};
const evidenceDir = process.argv[2] ? resolve(process.argv[2]) : null;
const sdk = `window.google = {accounts:{oauth2:{
  initTokenClient(options) {return {requestAccessToken() {
    options.callback({access_token:'fixture-token', expires_in:3600, scope:options.scope});
  }};},
  hasGrantedAllScopes() {return true;}
}}};`;

async function intercept(context, role) {
  const unexpected = [], apiReads = [];
  const {name, month, register, history} = leaveFixture(role);
  const id = role === 'admin' ? overview : 'fixture-personal';
  const ranges = new Map([["'工時核對'!A1:AH",month], ["'假別明細'!A1:L",register],
    ["'每月紀錄'!A1:H",history], ["'每日出勤明細'!A1:L",[]]]);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    const reject = () => {
      unexpected.push(request.method() + ' ' + url.origin + url.pathname);
      return route.abort();
    };
    const headers = {'access-control-allow-origin':site, 'access-control-allow-headers':'authorization',
      'access-control-allow-methods':'GET, OPTIONS'};
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    if (request.method() !== 'GET') return reject();
    if (url.origin === site) {
      if (url.pathname === '/portal-config.mjs') {
        return route.fulfill({contentType:'text/javascript', body:'export const config = ' + JSON.stringify(config)});
      }
      if (!/^\/(?:|[\w-]+\.(?:html|mjs|css)|assets\/(?:game\/)?[\w.-]+)$/.test(url.pathname)) return reject();
      const path = fileURLToPath(new URL(url.pathname.slice(1) || 'index.html', source));
      return route.fulfill({path, ...(path.endsWith('.mjs') ? {contentType:'text/javascript'} : {})});
    }
    if (url.href === 'https://accounts.google.com/gsi/client') {
      return route.fulfill({contentType:'text/javascript', body:sdk});
    }
    if (request.headers().authorization !== 'Bearer fixture-token') return reject();
    apiReads.push(url.href);
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/drive/v3/files') {
      const files = url.searchParams.get('spaces') === 'appDataFolder' ? [] : [{id, name, trashed:false,
        mimeType:'application/vnd.google-apps.spreadsheet', ownedByMe:role === 'admin', owners:[{permissionId:owner}]}];
      return route.fulfill({headers, json:{files}});
    }
    if (url.origin === 'https://sheets.googleapis.com' && url.pathname.startsWith('/v4/spreadsheets/' + id + '/values/')) {
      const range = decodeURIComponent(url.pathname.split('/').at(-1));
      if (ranges.has(range)) return route.fulfill({headers, json:{values:ranges.get(range)}});
    }
    return reject();
  });
  return {unexpected, apiReads};
}

async function checkLayout(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('.si-panel, .si-panel table')].every(el => {
      const {left,right} = el.getBoundingClientRect();
      return left >= 0 && right <= innerWidth + 1;
    })), 'The upload panel must fit without horizontal scrolling');
}

async function screenshot(page, width, step) {
  await checkLayout(page);
  if (!evidenceDir || width === 320) return;
  await page.locator('#report').screenshot({path:join(evidenceDir, width + '-' + step + '.png'), animations:'disabled'});
}

async function runFlow(page, width, file, capture = false) {
  const report = page.locator('#report');
  const panel = report.locator('.si-panel');
  const button = name => panel.getByRole('button', {name, exact:true});
  const title = name => panel.getByRole('heading', {name, exact:true});
  const month = panel.locator('input[type=month]');
  if (await month.inputValue() !== '2026-12') {
    await month.fill('2026-12');
    await month.blur();
  }
  if (capture) await screenshot(page, width, 'upload');
  if (file) {
    await panel.locator('input[type=file]').setInputFiles(file);
    await button('以此檔名預覽範例').click();
  } else {
    await button('使用範例班表預覽').click();
  }
  await title('核對預覽').waitFor();
  if (file) assert.ok((await panel.innerText()).includes(file.name));
  const rows = panel.locator('tbody tr');
  assert.equal(await rows.count(), 3);
  for (const [i,flag] of ['新增','變更','待核'].entries()) assert.ok((await rows.nth(i).innerText()).includes(flag));
  const next = button('前往確認登錄');
  assert.ok(await next.isDisabled());
  if (capture) await screenshot(page, width, 'review');
  await panel.getByRole('checkbox').check();
  await next.click();
  await title('確認登錄到出勤紀錄表').waitFor();
  assert.equal(await rows.count(), 2);
  assert.doesNotMatch((await rows.allTextContents()).join(' '), /員工 C/);
  await button('返回核對').click();
  assert.ok(await panel.getByRole('checkbox').isChecked());
  await next.click();
  if (capture) await screenshot(page, width, 'confirm');
  await button('模擬確認登錄').click();
  await title('模擬登錄完成').waitFor();
  const actual = await rows.evaluateAll(list => list.map(row => [...row.cells].slice(1).map(cell => cell.textContent)));
  assert.deepEqual(actual, [['員工 A','早診','新增'], ['員工 B','晚診','變更'], ['員工 C','午診','略過，保留原排班']]);
  assert.equal(await button('模擬確認登錄').count(), 0);
  if (capture) await screenshot(page, width, 'complete');
  await button('重新測試').click();
  await title('上傳本月班表').waitFor();
  assert.equal(await panel.locator('input[type=file]').inputValue(), '');
}

async function main(browser, role, width) {
  const context = await browser.newContext({viewport:{width,height:880}, isMobile:width < 500, serviceWorkers:'block'});
  try {
    const {unexpected, apiReads} = await intercept(context, role);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(7000);
    await page.goto(site);
    const report = page.locator('#report');
    const upload = report.getByRole('button', {name:'上傳排班表', exact:true});
    assert.equal(await upload.count(), 0);
    await page.getByRole('button', {name:'使用 Google 帳號登入'}).click();
    await report.waitFor();
    if (role === 'employee') {
      assert.equal(await upload.count(), 0);
      await report.getByRole('button', {name:'我的假別', exact:true}).click();
      assert.equal(await upload.count(), 0);
      assert.equal(await report.locator('input[type=file]').count(), 0);
    } else {
      const nav = report.locator('.overview-nav');
      assert.deepEqual(await nav.getByRole('button').allTextContents(), ['工時總覽','假別總覽','上傳排班表']);
      await nav.getByRole('button', {name:'假別總覽'}).click();
      await upload.click();
      assert.equal(await upload.getAttribute('aria-pressed'), 'true');
      const panel = report.locator('.si-panel');
      await panel.getByRole('button', {name:'範例測試', exact:true}).click();
      const picker = panel.locator('input[type=file]');
      const initialReads = apiReads.filter(url => !url.includes('spaces=appDataFolder'));
      const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
      const jpeg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
      const pdf = await page.pdf();
      const jpgFile = {name:'範例班表.JPG', mimeType:'image/jpeg', buffer:Buffer.from(jpeg,'base64')};
      const pngFile = {name:'範例班表.png', mimeType:'image/png', buffer:Buffer.from(png,'base64')};
      const pdfFile = {name:'範例班表.pdf', mimeType:'application/pdf', buffer:pdf};
      await runFlow(page, width, null, true);
      for (const file of [jpgFile, pngFile, pdfFile]) await runFlow(page, width, file);
      await picker.setInputFiles(jpgFile);
      await picker.setInputFiles({name:'unexpected.txt', mimeType:'text/plain', buffer:Buffer.from('fixture')});
      await panel.getByRole('alert').waitFor();
      assert.doesNotMatch(await panel.innerText(), /範例班表\.JPG/);
      assert.ok(await panel.getByRole('button',{name:/預覽/}).isDisabled());
      await panel.locator('.si-drop').evaluate((el, encoded) => {
        const dataTransfer = new DataTransfer();
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        dataTransfer.items.add(new File([bytes], '拖放範例.png', {type:'image/png'}));
        el.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer}));
      }, png);
      await panel.getByText(/拖放範例\.png/).first().waitFor();
      await panel.getByRole('button',{name:'以此檔名預覽範例'}).click();
      await panel.getByRole('heading',{name:'核對預覽'}).waitFor();
      assert.deepEqual(apiReads.filter(url => !url.includes('spaces=appDataFolder')), initialReads);
    }
    await page.getByRole('button', {name:'登出', exact:true}).click();
    assert.equal(await upload.count(), 0);
    assert.equal(await report.locator('.si-panel').count(), 0);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(role, width, 'OK');
  } finally { await context.close(); }
}

if (evidenceDir) await mkdir(evidenceDir, {recursive:true});
const browser = await chromium.launch({channel:'chrome', executablePath:process.env.CHROMIUM_EXECUTABLE_PATH, headless:true});
try {
  for (const width of [1280,390,320]) {
    for (const role of ['admin','employee']) await main(browser, role, width);
  }
} finally { await browser.close(); }
