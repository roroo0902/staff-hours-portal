import assert from 'node:assert/strict';

export async function checkAutoRefresh({page, role, origin, month, history, reads}) {
  const admin = role === 'admin';
  if (admin) {
    month[5][month[4].indexOf('類型')] = '時薪';
    // Choose the second employee, so falling back to the first cannot pass the refresh checks.
    const first = month[5].slice(0,9);
    month[5].splice(0,9,...month[6].slice(0,9));
    month[6].splice(0,9,...first);
  } else month.find(cells => cells[0] === '類型')[1] = '時薪';
  const personRows = history.filter(row => row[0] === '小禾' && row[1] === '2026/11');
  personRows.find(row => row[2] === '月結' && row[3] === '特休')[4] = '1';
  const annualEntry = personRows.find(row => row[2] === '登錄' && row[3] === '特休');
  annualEntry[6] = '240';
  history.splice(history.findIndex(row => row[2] === '登錄' && row[3] === '公喪假' && row[1] === '2026/11'), 1);
  const agreement = ['小禾','2026/11','約定工時','特休','','2026/03/12','240','已核對'];
  // Four hours count as half a day on the attendance chart, but one contracted leave day.
  const attendance = [
    ['姓名','本月應上班天數','已上班天數','特休認列天數','其他假別認列天數'],
    ['小禾',23,7,0.5,0]
  ];
  attendance.forEach((cells,i) => cells.forEach((value,j) => { month[i][29+j] = value; }));
  const login = () => page.locator('#login').click();
  const report = page.locator('#report');
  const conversion = report.locator('.attendance-breakdown .note');
  const gap = report.locator('.work-gap-value');
  const period = report.getByLabel('查看期間');
  const person = report.getByRole('button',{name:'查看小禾的個人工時'});
  const category = report.getByRole('button',{name:'查看特休逐日明細'});
  const converted = category.locator('span').last();
  const pending = '待填約定工時';
  await page.clock.install();
  await page.goto(origin);
  if (admin) await page.getByRole('checkbox',{name:/啟用大頭照/}).check();
  await login();
  await report.waitFor();
  if (admin) await page.locator('#profile-edit:enabled').waitFor();
  assert.equal(reads.profile,admin ? 1 : 0);
  if (admin) {
    await period.selectOption('month');
    await person.click();
  }
  assert.equal(await gap.innerText(), pending);
  assert.equal(await conversion.count(),0);
  await report.locator('.month-details summary').click();
  const previous = await gap.elementHandle();
  async function read(action) {
    const last = page.waitForRequest(req => decodeURIComponent(req.url()).includes('每日出勤明細'),{timeout:3500});
    await action();
    await last;
    await page.locator('#refresh:enabled').waitFor({state:'attached',timeout:3500});
  }
  const timer = () => page.clock.fastForward(60000);
  const visibility = hidden => page.evaluate(hidden => {
    Object.defineProperty(document,'hidden',{value:hidden,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await read(timer);
  assert.ok(await previous.evaluate(node => node.isConnected), 'unchanged data retains the actual controls');
  const profileReads = reads.profile;
  history.push(agreement);
  await read(timer);
  assert.match(await gap.innerText(), /60\s*分鐘/);
  assert.equal(await conversion.count(),1);
  assert.match(await conversion.innerText(),/出勤圖.*8 小時.*特休月結.*4 小時/);
  assert.equal(await report.locator('.attendance-value').textContent(),'32.6%');
  assert.ok(await conversion.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(await report.locator('.month-details').evaluate(el => el.open),true);
  for (const minutes of ['480','270','240']) {
    agreement[6] = annualEntry[6] = minutes;
    await read(timer);
    if (minutes === '480') assert.equal(await conversion.count(),0);
    if (minutes === '270') assert.match(await conversion.innerText(),/每 4 小時 30 分 折算 1 天/);
    assert.equal(await report.locator('.attendance-value').textContent(),'32.6%');
  }
  const week = report.locator('.week-node').first();
  await week.click();
  history.splice(history.indexOf(agreement),1);
  await visibility(true);
  const before = reads.report;
  await timer();
  assert.equal(reads.report,before,'hidden tab skips its timer');
  await read(() => visibility(false));
  assert.equal(await gap.innerText(),pending);
  assert.equal(await conversion.count(),0);
  assert.equal(await week.getAttribute('aria-pressed'),'true');
  if (admin) {
    await report.getByRole('button',{name:'‹ 全員總覽'}).click();
    await period.selectOption('month');
    history.push(agreement);
    await read(timer);
    assert.equal(await period.inputValue(),'month');
    assert.match(await person.locator('xpath=ancestor::tr').locator('[data-label="本月排班缺口"]').innerText(),/1\s*小時\s*00\s*分/);
    await report.getByRole('button',{name:'假別總覽',exact:true}).click();
    await report.getByRole('button',{name:'查看小禾的假別'}).click();
    history.splice(history.indexOf(agreement),1);
    await read(timer);
  } else await report.getByRole('button',{name:'我的假別'}).click();
  assert.equal(await converted.innerText(),pending);
  const expandable = await report.locator('.mh-more').isVisible();
  if (expandable) await report.locator('.mh-more').click();
  await category.click();
  history.push(agreement);
  await read(timer);
  assert.equal(await converted.innerText(),'4 小時');
  assert.equal(await report.locator('.mh-status').innerText(),'與月結相符');
  if (expandable) assert.equal(await report.locator('.mh-more').getAttribute('aria-expanded'),'true');
  assert.ok(await category.evaluate(el => el === document.activeElement),'selected category retains keyboard focus');
  history.splice(history.indexOf(agreement),1);
  await read(timer);
  assert.equal(await converted.innerText(),pending);
  assert.equal(await report.locator('.mh-status').innerText(),pending);
  await report.getByLabel('查詢月份').selectOption('2026/04');
  await report.getByRole('button',{name:'查看公喪假逐日明細'}).click();
  history.push(agreement);
  await read(timer);
  assert.equal(await report.getByLabel('查詢月份').inputValue(),'2026/04');
  assert.equal(await report.locator('.mh-detail h4').innerText(),'公喪假逐日明細');
  reads.status = 503;
  await visibility(false);
  await page.locator('#notice').getByText(/暫時無法完成/).waitFor();
  assert.equal(await report.getByLabel('查詢月份').inputValue(),'2026/04');
  reads.status = 200;
  await read(() => visibility(false));
  assert.doesNotMatch(await page.locator('#notice').innerText(),/暫時無法完成/);
  if (admin) {
    await report.getByRole('button',{name:'‹ 假別總覽'}).click();
    await report.getByRole('button',{name:'上傳排班表'}).click();
    await report.locator('.si-file').setInputFiles({name:'2026年11月班表.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')});
    const panel = await report.locator('.si-panel').elementHandle();
    history.splice(history.indexOf(agreement),1);
    await read(timer);
    assert.ok(await panel.evaluate(el => el.isConnected));
    assert.match(await report.locator('.si-source').first().innerText(),/2026年11月班表.pdf/);
  }
  assert.equal(reads.profile,profileReads,'background reads never restart the avatar request');
  let release;
  reads.block = new Promise(resolve => { release = resolve; });
  const started = page.waitForRequest(req => req.url().includes('spaces=drive'));
  await visibility(false);
  await started;
  await visibility(false);
  const busyReads = reads.report;
  await page.clock.fastForward(1000);
  assert.equal(reads.report,busyReads,'overlapping visibility events join the active read');
  await page.locator('#logout').click();
  release();
  reads.block = null;
  await page.waitForLoadState('networkidle');
  assert.equal(await report.textContent(),'');
  assert.ok(await report.isHidden());
  await login();
  await report.waitFor();
  reads.status = 403;
  await visibility(false);
  await report.waitFor({state:'hidden'});
  assert.equal(await report.textContent(),'');
  assert.match(await page.locator('#notice').innerText(),/沒有查詢權限/);
}
