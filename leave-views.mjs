import { leaveGuide } from './leave-guide.mjs';
import { applicationTypes, ambiguousLabels, monthlyCategories, annualBalanceDays } from './leave-categories.mjs?v=hourly-agreement-1';
const dayFormat = new Intl.NumberFormat('zh-TW', {maximumFractionDigits: 5});

function el(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function minutes(value) {
  if (!Number.isSafeInteger(value)) return typeof value === 'string' && value ? value : '待核對';
  const magnitude = Math.abs(value);
  return (value < 0 ? '−' : '') + Math.floor(magnitude / 60) + ' 小時 ' + (magnitude % 60) + ' 分';
}

function days(value) {
  return value == null ? '待核對' : dayFormat.format(value) + ' 天';
}

function dateSpan(item) {
  if (item.start === item.end && item.start) return item.start;
  if (item.kind === '留停' && item.start && !item.end && ['留停中','進行中'].includes(item.status)) return item.start + ' 起';
  return [item.start || '起日待核對', item.end || '迄日待核對'].join(' 至 ');
}

function statusLine(item) {
  if (item.kind === '登錄' && ambiguousLabels.has(item.category)) return el('span', '假別待核對', 'lv-state');
  return item.status && item.status !== '已核對' ? el('span', item.status, 'lv-state') : null;
}

function appendStatus(parent, item) {
  const status = statusLine(item);
  if (status) parent.append(' ', status);
}

function annualBlock(row, personal) {
  const annual = row.leaveRegister?.annual;
  const old = row.leave;
  const card = el('div', null, personal ? 'lv-hero' : 'lv-item');
  const head = el('div', null, 'lv-line');
  head.append(el('strong', personal ? '剩餘特休' : '特休'));
  const useMinutes = old && (!annual || old.asOf === annual.asOf);
  const source = useMinutes ? old : annual;
  const amount = key => annualBalanceDays(row, key, useMinutes);
  const number = annual || old ? amount('remaining') : '尚未同步';
  const balance = el('strong', (personal || number === '尚未同步' || number.includes('待') ? '' : '剩 ') + number, personal ? 'lv-number' : 'lv-balance');
  const summary = personal ? el('div', null, 'lv-allowance') : card;
  if (personal) { summary.append(head, balance); card.append(summary); }
  else { head.append(balance); card.append(head); }
  if (annual || old) {
    const used = amount('used');
    const quota = amount('entitlement');
    summary.append(el('p', '已休 ' + used + '／本期共 ' + quota, 'lv-sub'));
    if (personal && Number.isFinite(source.used) && Number.isFinite(source.entitlement) &&
        source.entitlement > 0 && source.used >= 0 && source.used <= source.entitlement &&
        (!annual || annual.status === '已核對')) {
      const meter = el('progress', null, 'lv-usage');
      meter.max = source.entitlement;
      meter.value = source.used;
      meter.setAttribute('aria-hidden', 'true');
      summary.append(meter);
    }
    if (annual) appendStatus(summary, annual);
    const expiry = annual ? annual.end : old?.expires;
    if (personal) {
      const period = el('div', null, 'lv-period');
      period.append(el('span', '特休到期'), el('strong', expiry || '待核對'),
        el('span', '本期起日 ' + ((annual ? annual.start : old.start) || '待核對')));
      card.append(period);
    } else card.append(el('p', '特休到期 ' + (expiry || '待核對'), 'lv-sub'));
  }
  return card;
}

function dayEntry(item) {
  const line = el('li');
  const seconds = Math.round(item.minutes * 60);
  const duration = Number.isInteger(item.minutes) ? minutes(item.minutes) : Number.isSafeInteger(seconds)
    ? minutes(Math.floor(seconds / 60)) + ' ' + (seconds % 60) + ' 秒' : '待核對';
  line.append(el('span', dateSpan(item)), el('span', item.minutes == null ? '分鐘待核對' : '登錄 ' + duration));
  appendStatus(line, item);
  return line;
}

function entryGroup(category, entries, caseId) {
  const group = el('details', null, 'lv-item lv-disclosure');
  group.dataset.disclosure = JSON.stringify([category,caseId]);
  const summary = el('summary');
  summary.append(el('strong', category), el('span', (caseId ? '' : '登錄 ') + entries.length + ' 筆', 'lv-count'));
  if (entries.some(row => row.status.startsWith('待') || ambiguousLabels.has(row.category))) summary.append(el('span', '待核對', 'lv-state'));
  const list = el('ul', null, 'lv-entries');
  list.append(...entries.map(dayEntry));
  group.append(summary);
  if (caseId) group.append(el('p', '案件 ' + caseId, 'lv-sub'));
  group.append(list);
  return group;
}

function caseBlock(item, entries) {
  const card = el('div', null, 'lv-item');
  const head = el('div', null, 'lv-line');
  head.append(el('strong', item.category));
  const hasAllowance = item.entitlement != null || item.used != null || item.remaining != null;
  if (hasAllowance && item.remaining != null) head.append(el('strong', '剩 ' + days(item.remaining), 'lv-balance'));
  else appendStatus(head, item);
  card.append(head);
  if (hasAllowance) {
    card.append(el('p', '已休 ' + days(item.used) + '／本次共 ' + days(item.entitlement), 'lv-sub'));
    if (item.remaining != null) appendStatus(card, item);
  }
  const periodLabel = item.kind === '留停' ? '留停期間' : ['婚假','喪假'].includes(item.category) ? '可休期間' : '案件期間';
  card.append(el('p', periodLabel + ' ' + dateSpan(item), 'lv-sub'));
  if (entries.length) card.append(entryGroup('登錄明細', entries, item.id));
  else if (item.id) {
    const more = el('details', null, 'lv-disclosure');
    more.dataset.disclosure = JSON.stringify([item.category,item.id]);
    more.append(el('summary', '查看案件編號'), el('p', item.id, 'lv-sub'));
    card.append(more);
  }
  return card;
}

function registeredBlocks(row, category) {
  const records = (row.leaveRegister?.records ?? []).filter(item => !category || item.category === category);
  const blocks = [];
  const groups = new Map();
  const entries = records.filter(item => item.kind === '登錄');
  const matched = new Set();
  for (const item of records.filter(item => item.kind !== '登錄')) {
    const linked = entries.filter(record => item.id && record.id === item.id && record.category === item.category);
    linked.forEach(record => matched.add(record));
    blocks.push(caseBlock(item, linked));
  }
  for (const item of entries) {
    if (matched.has(item)) continue;
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }
  for (const [name, items] of groups) blocks.push(entryGroup(name, items));
  return blocks;
}

function registerNotice(status) {
  return {missing:'其他假別明細尚未同步。', invalid:'假別明細待核對，請聯絡管理者。', unavailable:'目前無法讀取假別明細，請稍後重新整理。'}[status] ?? '';
}

export function durationLabel(seconds) {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds / 60) % 60;
  const secs = seconds % 60;
  return [hours && hours + ' 小時', mins && mins + ' 分', secs && secs + ' 秒'].filter(Boolean).join(' ') || '0 小時';
}

function monthlyLeaveSeconds(record, category) {
  const daysUsed = record.days[category];
  const secondsPerDay = category === '特休' ? record.annualDaySeconds : 8 * 3600;
  if (daysUsed === 0) return 0;
  return daysUsed == null || secondsPerDay == null ? null : Math.round(daysUsed * secondsPerDay);
}

function monthlyComparison(record, category, entries) {
  const daysUsed = record.days[category];
  const expectedSeconds = monthlyLeaveSeconds(record, category);
  const incomplete = entries.some(entry => entry.minutes == null || entry.status === '待核對');
  const unclassified = record.entries.some(entry => entry.category === '假別待核');
  const logged = entries.reduce((sum, entry) => sum + (entry.minutes ?? 0), 0);
  let state = '待核對';
  let difference = '待核對';
  const missingAgreement = category === '特休' && record.annualDaySeconds == null &&
    (daysUsed > 0 || entries.some(entry => entry.minutes !== 0));
  if (missingAgreement) {
    state = difference = '待填約定工時';
  } else if (daysUsed == null) {
    state = '尚無月結資料';
    difference = '—';
  } else if (!incomplete && !unclassified) {
    if (!entries.length) {
      state = daysUsed === 0 ? '月結 0 天' : '缺逐日紀錄';
      difference = '—';
    } else if (expectedSeconds !== null) {
      const delta = Math.round(logged * 60) - expectedSeconds;
      difference = delta ? (delta < 0 ? '少 ' : '多 ') + durationLabel(Math.abs(delta)) : '0 小時';
      if (!delta) state = '與月結相符';
    }
  }
  const heading = el('div', null, 'mh-compare-title');
  const tone = state === '與月結相符' ? 'mh-match' : ['待核對', '缺逐日紀錄', '待填約定工時'].includes(state) ? 'mh-review' : 'mh-neutral';
  heading.append(el('h4', category + '核對'), el('span', state, 'mh-status ' + tone));
  const totals = el('dl', null, 'mh-metrics');
  const loggedLabel = !entries.length ? '無紀錄' : incomplete ? '待核對' : durationLabel(Math.round(logged * 60));
  for (const [label, value] of [['月結天數', daysUsed == null ? '未填' : days(daysUsed)], ['逐日登錄', loggedLabel], ['登錄比月結', difference]]) {
    const fact = el('div');
    fact.append(el('dt', label), el('dd', value));
    totals.append(fact);
  }
  return [heading, totals];
}

function monthlyRecords(history, state) {
  const section=el('section',null,'mh-history');
  const toolbar = el('div', null, 'mh-month');
  const label = el('label', '查詢月份'), select = el('select');
  select.id = 'leave-history-month';
  label.htmlFor = select.id;
  const previous = el('button', '‹', 'mh-step'), next = el('button', '›', 'mh-step');
  previous.type = next.type = 'button';
  previous.setAttribute('aria-label', '上一個有紀錄的月份');
  next.setAttribute('aria-label', '下一個有紀錄的月份');
  for (const {month} of history) {
    const [year,m]=month.split('/');
    const option=el('option',year+' 年 '+Number(m)+' 月'); option.value=month; select.append(option);
  }
  if (history.some(record => record.month === state.month)) select.value = state.month;
  toolbar.append(label, previous, select, next);
  const comparison = el('section', null, 'mh-compare');
  comparison.setAttribute('aria-live', 'polite');
  comparison.setAttribute('aria-atomic', 'true');
  const columns=el('div',null,'mh-columns');
  section.append(toolbar,comparison,columns);
  let active=state.category ?? '特休', expanded=state.expanded ?? false;
  function render() {
    const index = select.selectedIndex;
    const record = history[index];
    previous.disabled = index === history.length - 1;
    next.disabled = index === 0;
    const items=el('section',null,'mh-summary'), detail=el('section',null,'mh-detail');
    items.append(el('h4','月結紀錄'));
    const head=el('div',null,'mh-row mh-row-head');
    head.append(...['假別','月結天數','折算時數'].map(t=>el('span',t))); items.append(head);
    const categories=record.entries.some(e=>e.category==='假別待核')?[...monthlyCategories,'假別待核']:monthlyCategories;
    if (!categories.includes(active)) active = '特休';
    Object.assign(state, {month:record.month, category:active, expanded});
    const entries = record.entries.filter(e => e.category === active);
    comparison.replaceChildren(...monthlyComparison(record, active, entries));
    let other=0;
    for (const category of categories) {
      const d=record.days[category], b=el('button',null,'mh-row'); b.type='button';
      if (category!=='特休' && !d && !record.entries.some(r=>r.category===category)) {
        if (category !== active || expanded) other++;
        if (!expanded && category !== active) b.classList.add('mh-secondary');
      }
      b.setAttribute('aria-label','查看'+category+'逐日明細'); b.setAttribute('aria-pressed',String(category===active));
      const seconds = monthlyLeaveSeconds(record, category);
      const converted = d == null ? '—' : seconds == null ? '待填約定工時' : dayFormat.format(seconds / 3600) + ' 小時';
      b.append(el('span',category),el('span',d==null?'未填':days(d)),el('span',converted));
      b.onclick=()=>{active=category;render();itemsFocus(category);};
      items.append(b);
    }
    if(other) {
      const more=el('button',expanded?'收合其他假別':'展開其他 '+other+' 項假別','mh-more'); more.type='button';
      more.setAttribute('aria-expanded',String(expanded));
      more.onclick=()=>{expanded=!expanded;render();columns.querySelector('.mh-more')?.focus();};
      items.append(more);
    }
    detail.append(el('h4',active+'逐日明細'));
    if(entries.length) {
      const list=el('ul',null,'mh-entries');
      for (const e of entries) {
        const line=el('li');
        const amount = el('strong', e.minutes == null ? '時數待核對' : durationLabel(Math.round(e.minutes * 60)));
        if (e.minutes != null && e.status === '待核對') amount.append(' ', el('span', '待核對', 'lv-state'));
        line.append(el('span',e.date), amount);
        list.append(line);
      }
      detail.append(list);
    } else detail.append(el('p','目前沒有逐日登錄。','lv-sub'));
    const annualSeconds = record.annualDaySeconds;
    const basisNote = annualSeconds == null ? '特休：待填約定工時。其他假別 1 天折算 8 小時。'
      : annualSeconds === 8 * 3600 && !record.contractMinutes ? '1 天折算 8 小時。'
      : '特休 1 天折算 ' + dayFormat.format(annualSeconds / 3600) + ' 小時。其他假別 1 天折算 8 小時。';
    items.append(el('p',basisNote,'lv-sub'));
    columns.replaceChildren(items,detail);
  }
  function itemsFocus(category) {
    const selected=[...columns.querySelectorAll('.mh-row[aria-pressed]')].find(b=>b.getAttribute('aria-label')==='查看'+category+'逐日明細');
    selected?.focus({preventScroll:true});
  }
  select.onchange=()=>{expanded=false;render();};
  function step(offset, button) {
    select.selectedIndex += offset;
    select.onchange();
    if (button.disabled) select.focus({preventScroll:true});
  }
  previous.onclick = () => step(1, previous);
  next.onclick = () => step(-1, next);
  render();
  return section;
}

export function personalLeaveView(row, status, historyStatus, state = {}) {
  const view = el('div', null, 'dashboard-body lv-body');
  const heading = el('div', null, 'lv-heading');
  const asOf = row.leaveRegister?.annual ? row.leaveRegister.annual.asOf : row.leave?.asOf;
  if (asOf) heading.append(el('p', '結算至 ' + asOf, 'period-meta'));
  heading.append(el('h2', row.name + '的假別'));
  view.append(heading, annualBlock(row, true), el('h3', '已登錄假別', 'lv-heading-small'));
  const history=row.monthlyHistory??[];
  const tabs=el('div',null,'mh-tabs'), content=el('div');
  tabs.setAttribute('role','group'); tabs.setAttribute('aria-label','已登錄假別檢視');
  const monthly=el('button','每月紀錄'), cases=el('button','案件與留停');
  monthly.type=cases.type='button';
  let historyPanel;
  function showMonthly(show) {
    state.monthly = show;
    monthly.setAttribute('aria-pressed',String(show)); cases.setAttribute('aria-pressed',String(!show));
    if (show) {
      const empty=historyStatus==='invalid'?'每月紀錄待核對。':historyStatus==='unavailable'?'目前無法讀取每月紀錄。':'尚無每月紀錄。';
      historyPanel ??= history.length ? monthlyRecords(history, state) : el('p', empty, 'lv-empty');
      content.replaceChildren(historyPanel);
    } else {
      const blocks=registeredBlocks(row);
      content.replaceChildren(...(blocks.length?blocks:[el('p',registerNotice(status)||'目前沒有其他假別登錄。','lv-empty')]));
    }
  }
  monthly.onclick=()=>showMonthly(true); cases.onclick=()=>showMonthly(false);
  tabs.append(monthly,cases); view.append(tabs,content); showMonthly(state.monthly ?? history.length>0);
  const options = el('details', null, 'lv-options lv-disclosure');
  options.append(el('summary', '其他可申請假別'), el('p', '以下為法定通則。部分工時依適用規定及約定工時計算；如有更優的勞動條件，依較優條件辦理。', 'lv-sub'));
  for (const name of applicationTypes) {
    const guide = leaveGuide[name];
    const detail = el('details', null, 'lv-guide');
    detail.name = 'leave-guide';
    const facts = el('dl');
    for (const [label, value] of [
      ['適用情況', guide.situation], ['天數或時數', guide.duration],
      ['給薪方式', guide.pay], ['所需文件', guide.documents],
    ]) {
      facts.append(el('dt', label), el('dd', value));
    }
    const link = el('a', '勞動部法規依據');
    link.href = guide.source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    detail.append(el('summary', name), facts, link);
    options.append(detail);
  }
  view.append(options);
  return view;
}

export function leaveOverviewView(data, filters, on, openPerson) {
  const content = el('div', null, 'dashboard-body lv-body');
  const heading = el('div', null, 'lv-heading');
  const settlement = row => row.leaveRegister?.annual ? row.leaveRegister.annual.asOf : row.leave?.asOf || '';
  const dates = new Set(data.rows.map(settlement));
  const asOf = [...dates][0];
  if (dates.size === 1 && asOf) heading.append(el('p', '結算至 ' + asOf, 'period-meta'));
  heading.append(el('h2', '全員假別總覽'));
  const tools = el('div', null, 'lv-tools');
  const searchLabel = el('label', '員工姓名');
  const search = el('input');
  search.type = 'search'; search.placeholder = '查詢姓名'; search.value = filters.name;
  const typeLabel = el('label', '假別篩選');
  const select = el('select');
  const labels = new Set(['特休', ...applicationTypes]);
  for (const row of data.rows) for (const item of row.leaveRegister?.records ?? []) labels.add(item.category);
  for (const name of ['', ...labels]) {
    const option = el('option', name || '全部假別'); option.value = name; select.append(option);
  }
  select.value = filters.category;
  searchLabel.append(search); typeLabel.append(select); tools.append(searchLabel, typeLabel);
  const count = el('div', null, 'lv-list-head');
  const quantity = el('span', null, 'lv-count');
  quantity.setAttribute('aria-live', 'polite');
  count.append(el('h3', '員工假別紀錄'), quantity);
  const grid = el('div', null, 'lv-grid');
  function update() {
    grid.replaceChildren();
    for (const row of data.rows) {
      if (!row.name.includes(filters.name.trim())) continue;
      const includeAnnual = !filters.category || filters.category === '特休';
      const blocks = registeredBlocks(row, filters.category);
      if (!includeAnnual && !blocks.length) continue;
      const card = el('article', null, 'lv-person');
      const control = el('button', row.name, 'lv-person-link');
      control.type = 'button'; control.setAttribute('aria-label', '查看' + row.name + '的假別');
      control.append(el('span', row.monthlyHistory?.length ? '查看每月紀錄' : '查看假別', 'lv-open-label'));
      on(control, 'click', () => openPerson(row));
      card.append(control);
      if (dates.size > 1) card.append(el('p', '結算至 ' + (settlement(row) || '待核對'), 'lv-item lv-sub'));
      if (includeAnnual) card.append(annualBlock(row, false));
      card.append(...blocks);
      grid.append(card);
    }
    const count = grid.childElementCount;
    quantity.textContent = '共 ' + count + ' 人';
    if (!count) grid.append(el('p', '沒有符合條件的紀錄。', 'lv-empty'));
  }
  on(search, 'input', () => { filters.name = search.value; update(); });
  on(select, 'change', () => { filters.category = select.value; update(); });
  content.append(heading, tools);
  if (registerNotice(data.leaveRegisterStatus)) content.append(el('p', registerNotice(data.leaveRegisterStatus), 'lv-empty'));
  content.append(count, grid); update();
  return content;
}
