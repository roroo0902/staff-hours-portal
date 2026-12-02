// Run with node. Local source and synthetic Google responses only; there is no live sign-in.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {leaveFixture} from './leave-fixture.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({chromium} = require('playwright')); }
catch { ({chromium} = require(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))); }
const browser = await chromium.launch({channel:'chrome',headless:true});
const origin = 'https://portal.example';
const source = new URL('../', import.meta.url);
const hash = value => createHash('sha256').update(value).digest('hex');
const owner = 'anonymous-owner', overview = 'anonymous-overview';
const config = {clientId:'anonymous-fixture',issuerFingerprint:hash(owner),adminFileFingerprint:hash(overview)};
const screenshots = process.argv.includes('--screenshots');

async function main(role,width) {
  const context = await browser.newContext({viewport:{width,height:844},deviceScaleFactor:2,serviceWorkers:'block'});
  try {
    const {name,month,register,history} = leaveFixture(role);
    const id = role === 'admin' ? overview : 'anonymous-personal';
    const requested = [];
    await context.route('**/*',async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) {
        if (url.pathname === '/portal-config.mjs') return route.fulfill({contentType:'text/javascript',body:'export const config='+JSON.stringify(config)});
        if (!/^\/(?:|[\w-]+\.(?:html|mjs|css)|assets\/(?:game\/)?[\w.-]+)$/.test(url.pathname)) return route.abort();
        const file = fileURLToPath(new URL(url.pathname.slice(1) || 'index.html',source));
        return route.fulfill({path:file, ...(file.endsWith('.mjs') ? {contentType:'text/javascript'} : {})});
      }
      if (url.href === 'https://accounts.google.com/gsi/client') {
        return route.fulfill({contentType:'text/javascript',body:`window.google={accounts:{oauth2:{
          initTokenClient(o){return {requestAccessToken(){o.callback({access_token:"fixture",expires_in:60,scope:o.scope})}}},
          hasGrantedAllScopes(){return true}
        }}};`});
      }
      const headers = {'access-control-allow-origin':origin,'access-control-allow-headers':'authorization'};
      if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if (req.method()!=='GET' || req.headers().authorization!=='Bearer fixture') return route.abort();
      if (url.origin==='https://www.googleapis.com' && url.pathname==='/drive/v3/files') {
        return route.fulfill({headers,json:{files:[{id,name,trashed:false,mimeType:'application/vnd.google-apps.spreadsheet',ownedByMe:role==='admin',owners:[{permissionId:owner}]}]}});
      }
      if (url.origin!=='https://sheets.googleapis.com' || !url.pathname.startsWith('/v4/spreadsheets/'+id+'/values/')) return route.abort();
      const range=decodeURIComponent(url.pathname.split('/').at(-1));
      const values = {"'工時核對'!A1:AC":month,"'假別明細'!A1:L":register,"'每月紀錄'!A1:H":history}[range];
      if (!values) return route.abort();
      requested.push(range);
      return route.fulfill({headers,json:{values}});
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('button',{name:'使用 Google 帳號登入'}).click();
    await page.getByRole('button',{name:role==='admin'?'假別總覽':'我的假別',exact:true}).click();
    const report = page.locator('#report');
    assert.deepEqual(requested,["'工時核對'!A1:AC","'假別明細'!A1:L","'每月紀錄'!A1:H"]);
    const layout = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth === innerWidth &&
      [...document.querySelectorAll('.lv-body,.lv-item,.lv-person,.lv-options')].every(n => n.scrollWidth<=n.clientWidth+1)));
    await layout();
    if (role==='admin') {
      await page.getByRole('heading',{name:'全員假別總覽'}).waitFor();
      if (screenshots && width===390) await report.screenshot({path:join(tmpdir(),'leave-admin-fixture.png')});
      const input=page.getByRole('searchbox',{name:'員工姓名'});
      const select=page.getByRole('combobox',{name:'假別篩選'});
      await input.fill('小禾'); assert.equal(await report.locator('.lv-person').count(),1);
      await select.selectOption('產假'); await page.getByText('沒有符合條件的紀錄。').waitFor();
      await input.fill(''); await page.getByRole('button',{name:'查看小晴的假別'}).click();
      await page.getByRole('heading',{name:'小晴的假別'}).waitFor();
      await report.getByText('與月結相符',{exact:true}).waitFor();
      await report.getByRole('button',{name:'案件與留停'}).click();
      assert.match(await report.innerText(),/2026\/11\/02 至 2026\/12\/27/);
      await page.getByRole('button',{name:'‹ 假別總覽'}).click();
      assert.equal(await select.inputValue(),'產假');
    } else {
      await page.getByRole('heading',{name:'小禾的假別'}).waitFor();
      await report.getByText('與月結相符',{exact:true}).waitFor();
      await report.getByLabel('查詢月份').selectOption('2026/04');
      await report.locator('.mh-status').filter({hasText:'待核對'}).waitFor();
      assert.match(await report.locator('.mh-detail').innerText(),/2026.04.10/);
      if(width<=560) await report.getByRole('button',{name:/展開其他/}).click();
      await report.getByRole('button',{name:'查看病假逐日明細'}).click();
      await report.getByText('尚無月結資料',{exact:true}).waitFor();
      await layout();
      await report.getByRole('button',{name:'案件與留停'}).click();
      const text=await report.innerText();
      assert.doesNotMatch(text,/小晴|C-0001/);
      assert.match(text,/已休 5 天／本期共 10 天/); assert.match(text,/剩 12 天/);
      await page.getByText('其他可申請假別',{exact:true}).click();
      await report.locator('.lv-options').getByText('產假',{exact:true}).waitFor();
      assert.doesNotMatch(await report.locator('.lv-options').innerText(),/剩|\d/);
      if (screenshots && width===390) await report.screenshot({path:join(tmpdir(),'leave-employee-fixture.png')});
      await page.locator('.lv-disclosure summary').filter({hasText:'登錄明細'}).click();
      assert.match(await report.innerText(),/C-0001/); await layout();
      await page.getByRole('button',{name:'我的工時'}).click();
      await page.getByRole('heading',{name:'小禾的工時地圖'}).waitFor();
      assert.match(await report.locator('.leave-balances').innerText(),/5 天/);
      await page.getByRole('button',{name:'查看每月假別'}).click();
      await report.getByText('與月結相符',{exact:true}).waitFor();
    }
    await layout();
    await page.getByRole('button',{name:'登出',exact:true}).click();
    assert.equal(await report.textContent(),'');
    console.log(role,width+'px OK');
  } finally { await context.close(); }
}
try { for (const width of [320,390,820,1180]) for (const role of ['admin','employee']) await main(role,width); }
finally { await browser.close(); }
