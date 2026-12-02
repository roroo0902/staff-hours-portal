import { applicationTypes, ambiguousLabels } from './leave-categories.mjs?v=leave-register-1';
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
  const number = annual ? days(annual.remaining) : old ? minutes(old.remaining) : '尚未同步';
  const balance = el('strong', (personal || number === '尚未同步' || number.includes('待') ? '' : '剩 ') + number, personal ? 'lv-number' : 'lv-balance');
  if (personal) card.append(head, balance);
  else { head.append(balance); card.append(head); }
  if (annual || old) {
    const used = annual ? days(annual.used) : minutes(old.used);
    const quota = annual ? days(annual.entitlement) : minutes(old.entitlement);
    card.append(el('p', '已休 ' + used + '／本期共 ' + quota, 'lv-sub'));
    if (annual) appendStatus(card, annual);
    const expiry = annual ? annual.end : old?.expires;
    card.append(el('p', '特休到期 ' + (expiry || '待核對'), 'lv-sub'));
    if (personal && old && (!annual || (annual.asOf && annual.asOf === old.asOf))) {
      const detail = el('details', null, 'lv-disclosure');
      detail.append(el('summary', '查看特休明細'), el('p', '本期起日 ' + (old.start || '待核對')),
        el('p', '本期額度 ' + minutes(old.entitlement)), el('p', '已休 ' + minutes(old.used)),
        el('p', '剩餘可休 ' + minutes(old.remaining)));
      card.append(detail);
    }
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

export function personalLeaveView(row, status) {
  const view = el('div', null, 'dashboard-body lv-body');
  const heading = el('div', null, 'lv-heading');
  const asOf = row.leaveRegister?.annual ? row.leaveRegister.annual.asOf : row.leave?.asOf;
  if (asOf) heading.append(el('p', '結算至 ' + asOf, 'period-meta'));
  heading.append(el('h2', row.name + '的假別'));
  view.append(heading, annualBlock(row, true), el('h3', '已登錄假別', 'lv-heading-small'));
  const blocks = registeredBlocks(row);
  view.append(...(blocks.length ? blocks : [el('p', registerNotice(status) || '目前沒有其他假別登錄。', 'lv-empty')]));
  const options = el('details', null, 'lv-options lv-disclosure');
  const applied = new Set(row.leaveRegister?.records.map(item => item.category));
  const list = el('ul');
  for (const name of applicationTypes.filter(name => !applied.has(name))) list.append(el('li', name));
  if (list.children.length) {
    options.append(el('summary', '其他可申請假別'), list);
    view.append(options);
  }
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
