// Run with Playwright and its Chromium and WebKit browsers installed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const site = 'https://hours.test';
const makeEntry = (total, gap) => ({
  actual: total === null ? null : total / 60, premium: 0, scheduled: 100,
  totalSeconds: total === null ? null : total * 60,
  gap: gap === null ? null : {hours: gap / 60, seconds: gap * 60}
});
const row = (name, monthly, first, second) => ({
  name, ...makeEntry(...monthly), monthlyHistory: [{month: '2026/11', entries: []}],
  weeks: [first, second].flatMap((values, index) => values ? [{
    week: index + 1, start: index ? '2026/11/02' : '2026/11/01',
    end: index ? '2026/11/08' : '2026/11/01', ...makeEntry(...values)
  }] : [])
});
const data = {role: 'admin', period: '2026/11/01 ～ 2026/11/08', asOf: '2026/11/08', rows: [
  row('A', [600, 0], [0, 0], [118, 61]), row('B', [599, 90], [122, 61], [119, 0]),
  row('C', [0, 60], [121, 120], [0, 60]), row('D', [null, null], null, null)
]};
async function fixture(route) {
  const url = new URL(route.request().url());
  if (url.origin !== site) return route.abort();
  if (url.pathname === '/app.mjs') return route.fulfill({
    contentType: 'text/javascript', body: `import {renderDashboard} from './hours-dashboard.mjs';
      document.body.classList.add('has-report');
      const report = document.getElementById('report');
      report.hidden = false;
      renderDashboard(report, ${JSON.stringify(data)}, () => true);`
  });
  const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  return route.fulfill({path, ...(path.endsWith('.mjs') ? {contentType: 'text/javascript'} : {})});
}
const cases = [
  ['desktop', chromium, {viewport: {width: 1280, height: 800}}],
  ['iPhone SE', webkit, devices['iPhone SE']],
  ['iPhone 13', webkit, devices['iPhone 13']],
  ['Android', chromium, devices['Pixel 7']]
];
for (const [name, engine, options] of cases) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage(options);
    await page.route('**/*', fixture);
    await page.goto(site);
    const roster = page.locator('.hours-roster');
    const buttons = roster.getByRole('button').and(roster.locator('thead button'));
    const order = async () => (await roster.locator('.staff-link').allTextContents()).join('');
    const touch = Boolean(options.hasTouch);
    const sizes = [options.viewport];
    if (touch) sizes.push({width: options.viewport.height, height: options.viewport.width});
    for (const size of sizes) {
      await page.setViewportSize(size);
      const period = page.getByRole('combobox', {name:'查看期間'});
      await period.selectOption('month');
      assert.equal(await buttons.count(), 2);
      await roster.getByRole('button', {name:'查看A的個人工時'}).click();
      await page.getByRole('button', {name:'‹ 全員總覽'}).click();
      assert.equal(await period.inputValue(), 'month');
      await period.selectOption('2');
      assert.equal(await buttons.count(), 4);
      const boxes = [];
      for (let i = 0; i < 4; i++) {
        const control = buttons.nth(i);
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= size.width + 1, name + ' button fits');
        assert.ok(box.width >= 48 && box.height >= (touch ? 48 : 40), name + ' target size');
        const group = control.locator('.sort-period');
        assert.equal(await group.isVisible(), size.width <= 840);
        assert.equal(await group.textContent(), i < 2 ? '本月累計' : '第 2 週');
        boxes.push(box);
      }
      if (size.width <= 840) {
        assert.ok(boxes[0].x + boxes[0].width + 7 <= boxes[1].x);
        assert.ok(boxes[0].y + boxes[0].height + 7 <= boxes[2].y);
      }
      for (const [col, expected] of [['CBAD', 'ABCD'], ['ACBD', 'BCAD'],
        ['CABD', 'BACD'], ['BCAD', 'ACBD']].entries()) {
        for (const [direction, names] of expected.entries()) {
          const control = buttons.nth(col);
          if (touch) await control.tap();
          else if (direction) await control.press('Enter');
          else await control.click();
          assert.equal(await order(), names);
          assert.equal(await roster.locator('th[aria-sort]').getAttribute('aria-sort'),
            direction ? 'descending' : 'ascending');
          assert.equal(await roster.locator('th[aria-sort] button').textContent(),
            await control.textContent());
        }
      }
      await period.selectOption('1');
      assert.equal(await order(), 'CBAD');
      console.log(name, size.width + '×' + size.height, 'four controls, eight orders and week change passed');
    }
  } finally {
    await browser.close();
  }
}
