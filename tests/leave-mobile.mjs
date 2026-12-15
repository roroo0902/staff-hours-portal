// Use --published to read the deployed static files. Google responses always use test fixtures.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {leaveFixture} from './leave-fixture.mjs';
import {checkAutoRefresh} from './check-auto-refresh.mjs';
import {checkLogin, fixtureGoogle} from './check-login.mjs';
import {applicationTypes} from '../leave-categories.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({chromium} = require('playwright')); }
catch { ({chromium} = require(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))); }
// --persistent-desktop uses visible Chrome and dedicated fixture profiles, never real accounts.
const desktop = process.argv.includes('--persistent-desktop');
const chrome = {channel:'chrome',executablePath:process.env.CHROMIUM_EXECUTABLE_PATH};
const browser = desktop ? null : await chromium.launch({...chrome,headless:true});
const origin = 'https://portal.example';
const source = new URL('../', import.meta.url);
const published = process.argv.includes('--published') ? new URL('https://roroo0902.github.io/staff-hours-portal/') : null;
const hash = value => createHash('sha256').update(value).digest('hex');
const owner = 'anonymous-owner', overview = 'anonymous-overview';
const config = {clientId:'anonymous-fixture',issuerFingerprint:hash(owner),adminFileFingerprint:hash(overview)};
const screenshots = process.argv.includes('--screenshots');
const autoRefresh = process.argv.includes('--auto-refresh');
const loginChecks = process.argv.includes('--login');

async function main(role,width) {
  const context = desktop
    ? await chromium.launchPersistentContext(join(tmpdir(),'staff-hours-fixture-'+role), {
        ...chrome, headless:false, viewport:{width,height:width===1366?768:1080}, serviceWorkers:'block'
      })
    : await browser.newContext({viewport:{width,height:844},deviceScaleFactor:2,serviceWorkers:'block'});
  try {
    const {name,month:sourceMonth,register,history} = leaveFixture(role);
    const month = sourceMonth.map(cells => [...cells]);
    const monthMetrics = {'應上班 h':40,'實際打卡 h':35,'含加成 h':35,'實際－應上 h':-5};
    for (const [label, value] of Object.entries(monthMetrics)) {
      if (role === 'admin') month[5][month[4].indexOf(label)] = value;
      else month.find(cells => cells[0] === label)[1] = value;
    }
    month[1][1] = '2026/11/01 ～ 2026/11/29';
    const weekly = [['員工','週次','起日','迄日','應上班 h','實際打卡 h','加班加成 h','差額 h','待核天數','核對狀態']];
    const periods = [['01','01'],['02','08'],['09','15'],['16','22'],['23','29']];
    for (const person of (role === 'admin' ? ['小禾','小晴'] : ['小禾'])) {
      periods.forEach(([start,end], i) => {
        if (person === '小晴' && i === 4) return; // This employee's last elapsed week has not synced.
        const actual = [8, 6, 7, 9, 5][i];
        weekly.push([person,i+1,'2026/11/'+start,'2026/11/'+end,8,actual,0,actual-8,
          i === 0 ? 1 : 0, i === 0 ? '待核對：打卡或假別' : '已核對']);
      });
    }
    weekly.forEach((cells, i) => {
      const line = (month[i] ??= []);
      cells.forEach((value, j) => { line[11+j] = value; });
    });
    for (const cells of history) {
      if (cells[0] === '小晴' && cells[5] === '2026/11/10') cells[5] = '2026/11/11';
    }
    history.push(['小禾','2026/11','登錄','公喪假','','2026/11/02','480','已登錄']);
    const id = role === 'admin' ? overview : 'anonymous-personal';
    const requested = [];
    const reads = {report:0, profile:0, block:null, status:200};
    let stored = null;
    await context.route('**/*',async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) {
        if (url.pathname === '/portal-config.mjs') return route.fulfill({contentType:'text/javascript',body:'export const config='+JSON.stringify(config)});
        if (!/^\/(?:|[\w-]+\.(?:html|mjs|css)|assets\/(?:game\/)?[\w.-]+)$/.test(url.pathname)) return route.abort();
        if (published) {
          const asset = new URL(url.pathname.slice(1) + url.search, published);
          const response = await context.request.get(asset.href,{maxRedirects:0});
          try {
            assert.ok(response.ok(), 'Could not read published asset ' + asset.pathname);
            return await route.fulfill({response});
          } finally { await response.dispose(); }
        }
        const file = fileURLToPath(new URL(url.pathname.slice(1) || 'index.html',source));
        return route.fulfill({path:file, ...(file.endsWith('.mjs') ? {contentType:'text/javascript'} : {})});
      }
      if (url.href === 'https://accounts.google.com/gsi/client') {
        return route.fulfill({contentType:'text/javascript',body:`(${fixtureGoogle})();`});
      }
      const headers = {'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,PATCH,POST,OPTIONS'};
      if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if (url.searchParams.get('spaces') === 'appDataFolder') {
        reads.profile++;
        return route.fulfill({headers,json:{files:stored?[{id:'avatar1'}]:[]}});
      }
      if (url.pathname === '/drive/v3/files/avatar1') return route.fulfill({headers,json:stored});
      if (url.pathname.startsWith('/upload/drive/v3/files')) {
        assert.equal(req.headers().authorization, 'Bearer fixture');
        if (req.method() === 'POST') {
          assert.match(req.postData(), /appDataFolder/);
          stored=JSON.parse(req.postData().match(/\{"photo":.*?\}/)[0]);
        } else {
          assert.equal(req.method(),'PATCH'); stored=req.postDataJSON();
        }
        return route.fulfill({headers,json:{id:'avatar1'}});
      }
      if (req.method()!=='GET' || req.headers().authorization!=='Bearer fixture') return route.abort();
      if (url.origin==='https://www.googleapis.com' && url.pathname==='/drive/v3/files') {
        reads.report++;
        if (reads.block) await reads.block;
        return route.fulfill({status:reads.status,headers,json:{files:[{id,name,trashed:false,mimeType:'application/vnd.google-apps.spreadsheet',ownedByMe:role==='admin',owners:[{permissionId:owner}]}]}});
      }
      if (url.origin!=='https://sheets.googleapis.com' || !url.pathname.startsWith('/v4/spreadsheets/'+id+'/values/')) return route.abort();
      const range=decodeURIComponent(url.pathname.split('/').at(-1));
      const values = {"'工時核對'!A1:AH":month,"'假別明細'!A1:L":register,"'每月紀錄'!A1:H":history}[range];
      if (!values) return route.abort();
      requested.push(range);
      return route.fulfill({headers,json:{values}});
    });
    const page = await context.newPage();
    if (loginChecks) {
      await checkLogin({page,origin,reads});
      console.log(role,width+'px login OK');
      return;
    }
    if (autoRefresh) {
      await checkAutoRefresh({page, role, origin, month, history, reads});
      console.log(role, width+'px background refresh OK');
      return;
    }
    await page.goto(origin);
    await page.getByRole('checkbox',{name:/啟用大頭照/}).check();
    await page.getByRole('button',{name:'使用 Google 帳號登入'}).click();
    {
      const edit=page.locator('#profile-edit'), save=page.locator('#profile-save');
      const file=page.locator('#profile-file'), preview=page.locator('#profile-preview img');
      const dialog=page.locator('#profile-dialog');
      const background=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/profile-park.png' && r.ok());
      await edit.click();
      await background;
      assert.equal(await dialog.isVisible(),true);
      assert.equal(await dialog.locator('input').count(),1);
      assert.equal(await file.getAttribute('type'),'file');
      assert.equal(await page.locator('#profile-card a').count(),0);
      assert.doesNotMatch(await dialog.innerText(),/Instagram|IG 帳號/i);
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await file.setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
      await page.locator('#profile-message').getByText(/JPG/).waitFor();
      await file.setInputFiles(fileURLToPath(new URL('assets/star.png',source)));
      await preview.waitFor();
      const photo=await preview.getAttribute('src');
      assert.equal(stored,null);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if (screenshots) await dialog.screenshot({path:join(tmpdir(),'profile-photo-'+role+'-'+width+'.png')});
      await save.click();
      await page.locator('#profile-avatar img').waitFor();
      assert.match(photo,/^data:image\/jpeg;base64,/);
      assert.deepEqual(stored,{photo});
      // Old profiles could include a handle. Their saved photo must still load.
      stored.handle = 'legacy.staff';
      await page.locator('#refresh').click();
      await page.locator('#profile-avatar img').waitFor();
      assert.equal(await page.locator('#profile-avatar img').getAttribute('src'),photo);
      assert.doesNotMatch(await page.locator('#profile-card').innerText(),/legacy.staff/);
      requested.length=0;
      await edit.click();
      await page.locator('#profile-remove').click();
      await page.locator('#profile-cancel').click();
      assert.ok(await page.locator('#profile-avatar img').isVisible());
      assert.equal(stored.photo,photo);
      await edit.click();
      await page.locator('#profile-remove').click();
      await save.click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(stored,{photo:''});
      assert.equal(await page.locator('#profile-avatar').getAttribute('href'),null);
      await page.locator('#refresh').click();
      await edit.waitFor();
    }
    if (role === 'admin') await page.getByRole('button',{name:'查看小禾的個人工時'}).click();
    const gap = page.locator('.work-gap');
    assert.equal(await gap.getByLabel('當週特休').count(),0);
    assert.match(await gap.locator('.work-gap-value').innerText(), /^0\s*分鐘/);
    assert.match(await gap.locator('.work-gap-note').innerText(), /已扣除請假/);
    await page.locator('.month-details summary').click();
    assert.match(await page.locator('.month-details').innerText(), /打卡＋加成合計/);
    assert.doesNotMatch(await page.locator('.month-details').innerText(), /應上時數|請假實際抵扣|打卡與應上差額/);
    assert.ok(await gap.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    const pending = page.locator('.week-node').first();
    await pending.click();
    assert.equal(await pending.locator('.node-gap').innerText(),'待核對');
    assert.equal(await page.locator('.week-detail > p').innerText(),'待核對：打卡或假別');
    assert.match(await page.locator('.week-detail').innerText(),/本週缺口（未扣請假）\s*待核對/);
    assert.match(await page.locator('.week-detail').innerText(),/本週缺口（含特休）\s*待核對/);
    assert.match(await page.locator('.week-detail').innerText(),/打卡＋加成合計\s*8 小時 0 分 0 秒/);
    assert.equal(await page.locator('.week-node').nth(1).locator('.node-gap').innerText(),'0');
    assert.equal(await page.locator('.week-node').nth(3).locator('.node-gap').innerText(),'+1 小時');
    assert.equal(await page.locator('.week-node').nth(4).locator('.node-gap').innerText(),'−3 小時');
    await page.locator('.week-node').nth(2).click();
    assert.match(await page.locator('.week-detail h4').innerText(), /第 3 週/);
    assert.match(await page.locator('.week-detail').innerText(), /本週缺口（未扣請假）\s*1 小時 0 分/);
    if (role === 'admin') {
      await page.getByRole('button',{name:'‹ 全員總覽'}).click();
      const first = page.locator('.overview-table tbody tr').first();
      assert.match(await first.locator('[data-label="本月排班缺口"]').innerText(), /0\s*小時\s*00\s*分/);
      const period = page.getByRole('combobox',{name:'查看期間'});
      await period.selectOption('month');
      assert.equal(await first.locator('td[data-label^="本週"]').count(),0);
      await period.selectOption('1');
      assert.equal(await first.locator('[data-label="本週排班缺口"]').innerText(),'待核對');
      await period.selectOption('5');
      const second = page.locator('.overview-table tbody tr').nth(1);
      assert.equal(await second.locator('[data-label="本週排班缺口"]').innerText(),'待核對');
      await page.getByRole('checkbox',{name:'只看待核對'}).check();
      await page.locator('.review-person').filter({hasText:'小晴'}).getByRole('button',{name:'第 5 週工時待核對'}).click();
      assert.equal(await page.locator('.week-node').nth(4).getAttribute('data-state'),'missing');
      assert.match(await page.locator('.week-detail').innerText(),/第 5 週[\s\S]*本週工時資料待核對/);
      await page.getByRole('button',{name:'‹ 全員總覽'}).click();
    }
    await page.getByRole('button',{name:role==='admin'?'假別總覽':'我的假別',exact:true}).click();
    const report = page.locator('#report');
    const refresh = await page.locator('#refresh').evaluate(button => ({
      color: getComputedStyle(button).color, height: button.getBoundingClientRect().height
    }));
    assert.equal(refresh.color, 'rgb(255, 255, 255)');
    if (width <= 650) assert.ok(refresh.height >= 44);
    assert.deepEqual(requested,["'工時核對'!A1:AH","'假別明細'!A1:L","'每月紀錄'!A1:H"]);
    // Classic scrollbars occupy part of innerWidth in headed Chrome.
    const layout = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth === document.documentElement.clientWidth &&
      [...document.querySelectorAll('.lv-body,.lv-item,.lv-person,.lv-options,.mh-history,.mh-metrics,.mh-summary,.mh-detail')].every(n => n.scrollWidth<=n.clientWidth+1)));
    const comparison = report.locator('.mh-compare');
    async function checkComparison(state, facts) {
      assert.equal(await comparison.locator('.mh-status').innerText(), state);
      assert.deepEqual(await comparison.locator('dd').allTextContents(), facts);
    }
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
      await checkComparison('與月結相符', ['1.5 天', '12 小時', '0 小時']);
      await report.getByRole('button',{name:'上一個有紀錄的月份'}).click();
      await checkComparison('待核對', ['9 天', '4 小時', '少 68 小時']);
      await layout();
      if (screenshots) await report.screenshot({path:join(tmpdir(), 'leave-month-admin-'+width+'.png')});
      await report.getByRole('button',{name:'案件與留停'}).click();
      assert.match(await report.innerText(),/2026\/11\/02 至 2026\/12\/27/);
      await page.getByRole('button',{name:'‹ 假別總覽'}).click();
      assert.equal(await select.inputValue(),'產假');
    } else {
      await page.getByRole('heading',{name:'小禾的假別'}).waitFor();
      await checkComparison('與月結相符', ['1.5 天', '12 小時', '0 小時']);
      assert.equal(await report.locator('.lv-usage').evaluate(m => m.value / m.max), 0.5);
      const earlier = report.getByRole('button',{name:'上一個有紀錄的月份'});
      const later = report.getByRole('button',{name:'下一個有紀錄的月份'});
      assert.ok(await later.isDisabled());
      await earlier.click();
      assert.equal(await report.getByLabel('查詢月份').inputValue(), '2026/04');
      assert.ok(await earlier.isDisabled());
      await checkComparison('待核對', ['9 天', '4 小時', '少 68 小時']);
      if (screenshots) await report.screenshot({path:join(tmpdir(), 'leave-month-employee-'+width+'.png')});
      assert.match(await report.locator('.mh-detail').innerText(),/2026.04.10/);
      await report.getByRole('button',{name:'查看公喪假逐日明細'}).click();
      await checkComparison('待核對', ['0.125 天', '1 小時 1 分 30 秒', '多 1 分 30 秒']);
      await report.getByRole('button',{name:'查看其他假期逐日明細'}).click();
      await checkComparison('待核對', ['1 天', '待核對', '待核對']);
      await report.getByRole('button',{name:'查看事假逐日明細'}).click();
      await checkComparison('缺逐日紀錄', ['1 天', '無紀錄', '—']);
      if(width<=560) await report.getByRole('button',{name:/展開其他/}).click();
      await report.getByRole('button',{name:'查看病假逐日明細'}).click();
      await checkComparison('尚無月結資料', ['未填', '無紀錄', '—']);
      await later.click();
      await checkComparison('月結 0 天', ['0 天', '無紀錄', '—']);
      await report.getByLabel('查詢月份').selectOption('2026/04');
      await checkComparison('尚無月結資料', ['未填', '無紀錄', '—']);
      await layout();
      await report.getByRole('button',{name:'案件與留停'}).click();
      const text=await report.innerText();
      assert.doesNotMatch(text,/小晴|C-0001/);
      assert.match(text,/已休 5 天／本期共 10 天/); assert.match(text,/剩 12 天/);
      const options = report.locator('.lv-options');
      const toggle = options.locator(':scope > summary');
      const items = options.locator('.lv-guide');
      assert.equal(await items.first().isVisible(), false);
      await toggle.click();
      assert.equal(await items.count(), 17);
      assert.deepEqual(await items.locator('summary').allTextContents(), applicationTypes);
      for (const item of await items.all()) {
        await item.locator('summary').click();
        assert.equal(await options.locator('.lv-guide[open]').count(), 1);
        assert.deepEqual(await item.locator('dt').allTextContents(), ['適用情況','天數或時數','給薪方式','所需文件']);
        for (const field of await item.locator('dd').all()) {
          assert.ok(await field.isVisible() && (await field.innerText()).trim());
        }
        await layout();
      }
      await items.last().locator('summary').press('Enter');
      assert.equal(await options.locator('.lv-guide[open]').count(), 0);
      await toggle.click();
      assert.equal(await items.first().isVisible(), false);
      if (screenshots && width===390) await report.screenshot({path:join(tmpdir(),'leave-employee-fixture.png')});
      await page.locator('.lv-disclosure summary').filter({hasText:'登錄明細'}).click();
      assert.match(await report.innerText(),/C-0001/); await layout();
      await report.getByRole('button',{name:'每月紀錄',exact:true}).click();
      assert.equal(await report.getByLabel('查詢月份').inputValue(), '2026/04');
      await checkComparison('尚無月結資料', ['未填', '無紀錄', '—']);
      await page.getByRole('button',{name:'我的工時'}).click();
      await page.getByRole('heading',{name:'小禾的工時地圖'}).waitFor();
      await report.locator('.personal-leave summary').click();
      assert.match(await report.locator('.leave-balances').innerText(),/5 天/);
      await page.getByRole('button',{name:'查看每月假別'}).click();
      await report.getByText('與月結相符',{exact:true}).waitFor();
    }
    await layout();
    // Simulate a later sync with a positive month-end leave total but no dated entries.
    month[1][1] = '2026/11/01 ～ 2026/11/30';
    for (let i=history.length-1; i>0; i--) {
      const [person, period, kind] = history[i];
      if (person === '小禾' && period === '2026/11' && kind === '登錄') history.splice(i,1);
    }
    await page.locator('#refresh').click();
    const pendingText = '請假時數待核對';
    if (role === 'admin') {
      await report.getByRole('combobox',{name:'查看期間'}).selectOption('month');
      const staff = report.getByRole('row').filter({has:page.getByRole('button',{name:'查看小禾的個人工時'})});
      const monthlyGap = staff.locator('[data-label="本月排班缺口"]');
      assert.match(await monthlyGap.innerText(),/請假時數待核對/);
      assert.match(await monthlyGap.innerText(),/未扣請假[：:][\s約]*5\s*小時\s*0+\s*分/);
      await staff.getByRole('button',{name:'查看小禾的個人工時'}).click();
    }
    await gap.locator('.work-gap-value').getByText(pendingText,{exact:true}).waitFor();
    assert.equal(await gap.locator('.work-gap-value').innerText(),pendingText);
    assert.match(await gap.locator('.work-gap-note').innerText(),/未扣請假[：:][\s約]*300\s*分鐘/);
    assert.doesNotMatch(await gap.innerText(),/已扣除請假/);
    assert.ok(await gap.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth));

    // Keep the old 4,800-minute / 10-day quota: only the explicit agreement gives 4 hours.
    if (role === 'admin') month[5][month[4].indexOf('類型')] = '時薪';
    else month.find(cells => cells[0] === '類型')[1] = '時薪';
    const monthlyTotal = category => history.find(cells =>
      cells[0] === '小禾' && cells[1] === '2026/11' && cells[2] === '月結' && cells[3] === category);
    const agreement = ['小禾','2026/11','約定工時','特休','','2026/03/12','240','已核對'];
    const annualEntry = ['小禾','2026/11','登錄','特休','','2026/11/10','240','已登錄'];
    monthlyTotal('特休')[4] = '1';
    history.push(agreement, annualEntry);
    async function captureHourly(target, view) {
      if (!screenshots || ![390,820,1180].includes(width)) return;
      const version = published ? 'published' : 'local';
      await target.screenshot({path:join(tmpdir(), `hourly-${version}-${role}-${width}-${view}.png`)});
    }
    async function refreshHourlyReport(expectedOverviewGap, captureGap = false) {
      await page.locator('#refresh').click();
      if (role === 'admin') {
        await report.getByRole('combobox',{name:'查看期間'}).selectOption('month');
        const person = page.getByRole('button',{name:'查看小禾的個人工時'});
        const row = report.getByRole('row').filter({has:person});
        assert.match(await row.locator('[data-label="本月排班缺口"]').innerText(), expectedOverviewGap);
        if (captureGap) await captureHourly(report,'gap');
        await person.click();
      }
      await gap.waitFor();
    }
    async function openMonthlyLeave() {
      await report.locator('.personal-leave summary').click();
      await report.getByRole('button',{name:'查看每月假別'}).click();
    }
    const convertedAnnual = report.getByRole('button',{name:'查看特休逐日明細'}).locator('span').last();
    await refreshHourlyReport(/^(?:約\s*)?1\s*小時\s*00\s*分$/,true);
    assert.match(await gap.locator('.work-gap-value').innerText(), /^(?:約 )?60\s*分鐘$/);
    assert.equal(await gap.locator('.work-gap-note').innerText(),'已扣除請假');
    if (role === 'employee') await captureHourly(report.locator('.work-summary'),'gap');
    await openMonthlyLeave();
    await checkComparison('與月結相符',['1 天','4 小時','0 小時']);
    assert.equal(await convertedAnnual.innerText(),'4 小時');
    assert.match(await report.locator('.mh-summary .lv-sub').innerText(),/特休.*4 小時/);
    await captureHourly(report,'month');
    await report.getByRole('button',{name:'上一個有紀錄的月份'}).click();
    const pendingAgreement = '待填約定工時';
    await checkComparison(pendingAgreement,['9 天','4 小時',pendingAgreement]);
    assert.equal(await convertedAnnual.innerText(),pendingAgreement);
    await report.getByRole('button',{name:'查看公喪假逐日明細'}).click();
    await checkComparison('待核對',['0.125 天','1 小時 1 分 30 秒','多 1 分 30 秒']);
    await layout();

    async function checkMissingAgreement() {
      await refreshHourlyReport(/待填約定工時[\s\S]*未扣請假[：:][\s約]*5\s*小時\s*0+\s*分/);
      assert.equal(await gap.locator('.work-gap-value').innerText(),pendingAgreement);
      assert.match(await gap.locator('.work-gap-note').innerText(),/未扣請假[：:][\s約]*300\s*分鐘/);
      await openMonthlyLeave();
      await checkComparison(pendingAgreement,['1 天','4 小時',pendingAgreement]);
      assert.equal(await convertedAnnual.innerText(),pendingAgreement);
      assert.match(await report.locator('.mh-detail').innerText(),/2026\/11\/10\s+4 小時/);
      await layout();
    }
    // Clearing the agreement must override the same legacy quota and preserve the actual log.
    agreement.splice(5,3,'','',pendingAgreement);
    await checkMissingAgreement();

    monthlyTotal('特休')[4] = '0';
    history.splice(history.indexOf(annualEntry),1);
    await refreshHourlyReport(/^(?:約\s*)?5\s*小時\s*00\s*分$/);
    assert.match(await gap.locator('.work-gap-value').innerText(),/^(?:約 )?300\s*分鐘$/);
    await openMonthlyLeave();
    await checkComparison('月結 0 天',['0 天','無紀錄','—']);
    assert.equal(await convertedAnnual.innerText(),'0 小時');

    monthlyTotal('公喪假')[4] = '0.125';
    const otherEntry = ['小禾','2026/11','登錄','公喪假','','2026/11/12','60','已登錄'];
    history.push(otherEntry);
    await refreshHourlyReport(/^(?:約\s*)?4\s*小時\s*00\s*分$/);
    assert.match(await gap.locator('.work-gap-value').innerText(),/^(?:約 )?240\s*分鐘$/);
    assert.equal(await gap.locator('.work-gap-note').innerText(),'已扣除請假');

    // Entitlement snapshots alone do not establish this month's daily agreement.
    monthlyTotal('公喪假')[4] = '0';
    monthlyTotal('特休')[4] = '1';
    history.splice(history.indexOf(agreement),1);
    history.splice(history.indexOf(otherEntry),1,annualEntry);
    for (const [type, quotaMinutes, usedMinutes] of [['兼職',2400,1200],['時薪',4800,2400]]) {
      if (role === 'admin') month[5][month[4].indexOf('類型')] = type;
      else month.find(cells => cells[0] === '類型')[1] = type;
      month[1].splice(month[0].indexOf('本期特休額度（分鐘）'),3,quotaMinutes,usedMinutes,quotaMinutes-usedMinutes);
      await checkMissingAgreement();
    }
    await page.getByRole('button',{name:'登出',exact:true}).click();
    assert.equal(await report.textContent(),'');
    console.log(role,width+'px OK');
  } finally { await context.close(); }
}
const widths = desktop ? [1366,1920] : autoRefresh ? [390,1180] : [320,390,820,1180];
try { for (const width of widths) for (const role of ['admin','employee']) await main(role,width); }
finally { await browser?.close(); }
