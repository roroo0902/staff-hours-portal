import { durationLabel, leaveOverviewView, personalLeaveView } from './leave-views.mjs?v=weekly-leave-1';
import { eightHourDays } from './leave-categories.mjs?v=monthly-leave-1';

const numeric = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const known = value => Number.isFinite(value) && value >= 0;
const dayMs = 86_400_000;
const game = './assets/game/';

function node(tag, content, className) {
  const item = document.createElement(tag);
  if (content != null) item.textContent = content;
  if (className) item.className = className;
  return item;
}

function image(src, className) {
  const img = node('img', null, className);
  img.src = src;
  img.alt = '';
  return img;
}

function button(label, className) {
  const control = node('button', label, className);
  control.type = 'button';
  return control;
}

function amount(value) {
  if (!Number.isFinite(value)) return '待核';
  if (value > 0 && value < 0.005) return '少於 0.01';
  return numeric.format(value);
}

function withUnit(value, unit) {
  return Number.isFinite(value) ? amount(value) + ' ' + unit : '待核';
}

function clockDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours + ' 小時 ' + minutes + ' 分 ' + (seconds % 60) + ' 秒';
}

function pending(row) {
  if (row.status === '待核對：缺班表' && row.pendingDays === 0) return false;
  return row.pendingDays !== 0 || /待|缺|暫|未/.test(row.status);
}

function hasTimeComponents(row) {
  return known(row?.actual) && known(row?.premium);
}

function total(row) {
  if (!hasTimeComponents(row)) return null;
  if (Number.isSafeInteger(row.totalSeconds) && row.totalSeconds >= 0) {
    return { value: amount(row.totalSeconds / 3600), detail: clockDuration(row.totalSeconds) };
  }
  if (known(row.totalHours)) {
    const value = '約 ' + amount(row.totalHours);
    return { value, detail: value + ' 小時' };
  }
  return null;
}

export function overviewDuration(seconds, fallbackHours) {
  const exact = Number.isSafeInteger(seconds) && seconds >= 0;
  if (!exact && !known(fallbackHours)) return null;
  // Round the whole duration first so that 59 minutes 30 seconds carries into the next hour.
  const totalMinutes = Math.round(exact ? seconds / 60 : fallbackHours * 60);
  if (!Number.isSafeInteger(totalMinutes)) return null;
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60, approximate: !exact };
}

function durationClock(hours, minutes) {
  const clock = node('span', null, 'overview-duration');
  clock.append(node('b', hours), ' ', node('small', '小時'), ' ',
    node('b', String(minutes).padStart(2, '0')), ' ', node('small', '分'));
  return clock;
}

function durationCell(duration, label, className, noValue, state) {
  const cell = node('td', null, className);
  cell.dataset.label = label;
  if (!duration) {
    cell.textContent = noValue;
    return cell;
  }
  if (state) cell.append(node('small', state, 'cell-state'), ' ');
  if (duration.approximate) cell.append('約 ');
  cell.append(durationClock(duration.hours, duration.minutes));
  if (!duration.hours && !duration.minutes) cell.classList.add('zero-duration');
  return cell;
}

function gapMinutes(row) {
  if (!row?.gap) return null;
  const { hours, seconds } = row.gap;
  if (Number.isSafeInteger(seconds)) return amount(seconds / 60);
  return '約 ' + amount(hours * 60);
}

function shortDate(date) {
  return date.slice(5);
}

// The private report starts week 1 on the first of the month. Later weeks start on Monday.
// Future milestones extend past the report cutoff only when its calendar is identifiable.
export function reportWeeks(data) {
  const reported = new Map();
  for (const row of data.rows) {
    for (const week of row.weeks ?? []) {
      const other = reported.get(week.week);
      if (other && (other.start !== week.start || other.end !== week.end)) throw new Error('REPORT_FORMAT');
      reported.set(week.week, { number: week.week, start: week.start, end: week.end });
    }
  }
  const weeks = [...reported.values()].sort((a, b) => a.number - b.number);
  const match = /^(\d{4}\/\d{2})\/01\s*～\s*(\d{4}\/\d{2}\/\d{2})$/.exec(data.period);
  if (!match || !weeks.length || !match[2].startsWith(match[1] + '/')) return weeks;
  const iso = ms => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');
  const cutoff = Date.parse(match[2].replaceAll('/', '-'));
  const first = Date.parse(match[1].replace('/', '-') + '-01');
  const monthEnd = new Date(first);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const calendar = [];
  for (let start = first; start <= monthEnd.getTime();) {
    const number = calendar.length + 1;
    const daysUntilSunday = (7 - new Date(start).getUTCDay()) % 7;
    const end = Math.min(start + daysUntilSunday * dayMs, monthEnd.getTime());
    const entry = reported.get(number);
    const future = start > cutoff;
    const lastDay = iso(future ? end : Math.min(end, cutoff));
    // An older report may use a different week convention. Show its own dates in that case.
    if (entry && (entry.start !== iso(start) || entry.end > lastDay)) return weeks;
    calendar.push(entry ?? { number, start: iso(start), end: lastDay, future, missing: !future });
    start = end + dayMs;
  }
  return weeks.at(-1).number > calendar.length ? weeks : calendar;
}

function stamp(data) {
  return '核對期間　' + data.period + '　｜　更新（台灣時間）' + data.asOf;
}

function scene() {
  const stage = node('div', null, 'game-scene');
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', '瑪利歐站在問號磚下，前方有栗寶寶。');
  stage.append(image(game + 'overtime-idle.png'));
  return stage;
}

async function playOvertime(stage) {
  if (stage.querySelector('.game-playback')) return;
  const playback = node('img', null, 'game-playback');
  playback.alt = '';
  playback.hidden = true;
  stage.append(playback);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let clipUrl;
  try {
    if (reducedMotion) {
      playback.src = game + 'overtime-still.png';
    } else {
      const response = await fetch(game + 'overtime.gif', { cache: 'force-cache' });
      if (!response.ok) throw new Error('Could not load overtime animation');
      const clip = await response.blob();
      if (!stage.isConnected) return;
      // A fresh URL restarts the one-shot GIF even when its bytes are cached.
      clipUrl = URL.createObjectURL(clip);
      playback.src = clipUrl;
    }
    await playback.decode();
    if (!stage.isConnected) return;
    playback.hidden = false;
    await new Promise(resolve => setTimeout(resolve, reducedMotion ? 1600 : 7000));
  } catch (error) {
    console.warn('Overtime animation unavailable', error);
  } finally {
    playback.remove();
    if (clipUrl) URL.revokeObjectURL(clipUrl);
  }
}

function monthStat(label, value, unit, badge, formula) {
  const stat = node('div', null, 'month-stat');
  const line = node('div', null, 'number-line');
  line.append(node('strong', value ?? '待核'));
  if (value != null) line.append(node('small', unit));
  if (badge) line.append(node('span', badge, 'state-tag'));
  stat.append(node('h3', label), line, node('p', formula, 'formula'));
  return stat;
}

function detailsList(row) {
  const details = node('dl', null, 'report-facts');
  const combined = total(row);
  const values = [
    ['應上時數', withUnit(row.scheduled, '小時')],
    ['實際打卡', withUnit(row.actual, '小時')],
    ['加班加成', withUnit(row.premium, '小時')],
    ['打卡＋加成合計', combined ? (pending(row) ? '暫計 ' : '') + combined.detail : '待核'],
    ['打卡與應上差額', Number.isFinite(row.difference)
      ? (row.difference < 0 ? '少 ' : row.difference > 0 ? '多 ' : '') + withUnit(Math.abs(row.difference), '小時') : '待核'],
    ['排班缺口', row.gap ? (row.gap.estimated ? '暫估 ' : '') + gapMinutes(row) + ' 分鐘' : '待核'],
    ['待核天數', withUnit(row.pendingDays, '天')], ['核對狀態', row.status],
  ];
  for (const [label, value] of values) {
    const pair = node('div');
    pair.append(node('dt', label), node('dd', value));
    details.append(pair);
  }
  return details;
}

export function weeklyAnnualLeave(row, week) {
  const days = new Map();
  if (!week) return { days, note: '尚無週次資料。' };
  if (week.future) return { days, note: '這一週尚未納入工時核對。' };
  const month = week.start.slice(0, 7);
  const history = row.monthlyHistory?.find(record => record.month === month);
  const register = row.leaveRegister;
  const asOf = register?.annual?.asOf;
  let entries;
  let note = '';
  if (history) {
    entries = history.entries;
  } else if (asOf?.startsWith(month + '/') && asOf >= week.start) {
    entries = register.records.filter(entry => entry.kind === '登錄' && entry.start <= asOf).map(entry => ({
      category: entry.category, date: entry.start, end: entry.end, minutes: entry.minutes, status: entry.status
    }));
    if (asOf < week.end) note = '假別資料截至 ' + shortDate(asOf) + '。';
  } else {
    return { days, note: '這一週的特休明細尚未提供。' };
  }
  let unresolved = false;
  for (const entry of entries) {
    if (!['特休', '特別休假', '假別待核'].includes(entry.category)) continue;
    const lastDate = entry.end || entry.date;
    if (entry.date > week.end || (lastDate && lastDate < week.start)) continue;
    if (!entry.date || (entry.end && entry.end !== entry.date) || entry.category === '假別待核') {
      unresolved = true;
      continue;
    }
    const day = days.get(entry.date) ?? { seconds: 0, pending: false };
    if (entry.minutes == null || day.seconds == null) day.seconds = null;
    else day.seconds += Math.round(entry.minutes * 60);
    if (entry.status === '待核對' || entry.minutes == null) day.pending = true;
    days.set(entry.date, day);
  }
  if (unresolved) note = [note, '有假別或日期待核對。'].filter(Boolean).join(' ');
  if (!days.size && !note) note = '本週沒有已登錄的特休。';
  return { days, note };
}

function monthlyCard(row, overtime, weeklyLeave) {
  const card = node('section', null, 'month-card');
  const pair = node('div', null, 'month-pair');
  const sum = total(row);
  const monthTotal = monthStat('本月合計', sum?.value, '小時', sum && pending(row) ? '暫計' : '',
    '實際打卡 ' + withUnit(row.actual, '小時') + ' ＋ 加班加成 ' + withUnit(row.premium, '小時'));
  monthTotal.classList.add('month-total');
  monthTotal.append(overtime);
  const gap = monthStat('本月排班缺口', gapMinutes(row), '分鐘', row.gap?.estimated ? '暫估' : '',
    '同期應上 ' + withUnit(row.scheduled, '小時') + '　·　實際打卡 ' + withUnit(row.actual, '小時'));
  gap.append(weeklyLeave);
  pair.append(monthTotal, gap);
  const details = node('details', null, 'month-details');
  details.append(node('summary', '查看明細'), node('p', '員工類型　' + row.type, 'note'), detailsList(row));
  card.append(pair, details);
  return card;
}

function leaveAmount(minutes) {
  return node('span', eightHourDays(minutes), Number.isSafeInteger(minutes) ? 'leave-days' : 'state-tag');
}

function leaveSettlement(date) {
  return /^\d{4}\/\d{2}\/\d{2}$/.test(date) ? '特休結算至 ' + date : '特休結算日　' + (date || '待核對');
}

function leaveFact(label, value) {
  const pair = node('div');
  const description = node('dd');
  description.append(value);
  pair.append(node('dt', label), description);
  return pair;
}

function personalLeave(leave, on, openHistory) {
  const card = node('section', null, 'leave-card');
  const head = node('div', null, 'section-heading');
  head.append(node('h3', '我的特休'));
  card.append(head);
  if (!leave) {
    card.append(node('p', '特休資料尚未同步。', 'note'));
    return card;
  }
  head.append(node('small', leaveSettlement(leave.asOf)));
  const summary = node('div', null, 'leave-summary');
  const balances = node('dl', null, 'leave-balances');
  balances.append(leaveFact('剩餘可休', leaveAmount(leave.remaining)), leaveFact('到期日', leave.expires || '—'));
  const toggle = button('查看特休明細', 'leave-toggle');
  const facts = node('dl', null, 'leave-facts report-facts');
  facts.id = 'personal-leave-facts';
  facts.hidden = true;
  facts.append(leaveFact('本期起日', leave.start || '—'), leaveFact('本期額度', leaveAmount(leave.entitlement)),
    leaveFact('已休', leaveAmount(leave.used)));
  toggle.setAttribute('aria-controls', facts.id);
  toggle.setAttribute('aria-expanded', 'false');
  on(toggle, 'click', () => {
    facts.hidden = !facts.hidden;
    toggle.setAttribute('aria-expanded', String(!facts.hidden));
    toggle.textContent = facts.hidden ? '查看特休明細' : '收合特休明細';
  });
  summary.append(balances, toggle);
  card.append(summary, facts);
  const history = button('查看每月假別', 'lv-person-link');
  on(history, 'click', openHistory);
  card.append(history);
  return card;
}

export function renderDashboard(host, data, isActive) {
  if (!data || !Array.isArray(data.rows) || !data.rows.length ||
      !['employee', 'admin'].includes(data.role) || (data.role === 'employee' && data.rows.length !== 1)) {
    throw new Error('REPORT_FORMAT');
  }
  const admin = data.role === 'admin';
  let overviewMode = 'hours';
  const leaveFilters = {name: '', category: ''};
  const weeks = reportWeeks(data);
  let selected = weeks.filter(week => !week.future && !week.missing).at(-1)?.number ?? null;
  const bar = node('div', null, 'dashboard-bar');
  const brand = node('strong');
  brand.append(image('./assets/star.png'), document.createTextNode('診所工時查詢'));
  bar.append(brand, node('span', admin ? '管理者' : '員工'));
  const page = node('div');
  host.classList.add('hours-dashboard');
  host.replaceChildren(bar, page);
  function on(control, event, handler) {
    control.addEventListener(event, () => {
      if (host.contains(control) && isActive()) handler();
    });
  }
  function focusHeading() {
    const heading = page.querySelector('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }
  function openPerson(row) {
    personal(row, selected);
    focusHeading();
  }

  function staffCell(row) {
    const name = node('th', null, 'name-cell');
    name.scope = 'row';
    const link = button(row.name, 'staff-link');
    link.setAttribute('aria-label', '查看' + row.name + (overviewMode === 'leave' ? '的個人特休' : '的個人工時'));
    on(link, 'click', () => openPerson(row));
    name.append(link);
    return name;
  }

  function switcher(items, active, select) {
    const nav = node('nav', null, 'overview-nav');
    nav.setAttribute('aria-label', admin ? '管理者總覽' : '個人查詢');
    for (const [mode, label] of items) {
      const control = button(label);
      control.setAttribute('aria-pressed', String(active === mode));
      on(control, 'click', () => {
        if (mode === active) return;
        select(mode);
        focusHeading();
      });
      nav.append(control);
    }
    return nav;
  }

  function overview() {
    const nav = switcher([['hours', '工時總覽'], ['leave', '假別總覽']], overviewMode, mode => {
      overviewMode = mode;
      overview();
    });
    page.replaceChildren(nav, overviewMode === 'leave'
      ? leaveOverviewView(data, leaveFilters, on, openPerson) : hoursOverview());
  }

  function hoursOverview() {
    const content = node('div', null, 'dashboard-body');
    const head = node('div', null, 'overview-head');
    const title = node('div');
    title.append(node('h2', '全員工時總覽'), node('p', stamp(data), 'period-meta'));
    head.append(title);
    const wrap = node('div', null, 'overview-table-wrap');
    function updateTable() {
      const week = weeks.find(item => item.number === selected);
      const table = node('table', null, 'overview-table');
      table.setAttribute('aria-label', '全員月累計及所選週工時');
      const header = table.createTHead();
      const group = header.insertRow();
      const units = header.insertRow();
      for (const [label, grouped] of [['姓名', false], ['本月累計', true], [week ? '第 ' + week.number + ' 週' : '單週', true], ['月待核', false]]) {
        const th = node('th', label);
        if (grouped) {
          th.colSpan = 2; th.scope = 'colgroup';
          for (const label of ['打卡＋加成合計', '排班缺口']) {
            const metric = node('th', label); metric.scope = 'col'; units.append(metric);
          }
        } else { th.rowSpan = 2; th.scope = 'col'; }
        group.append(th);
      }
      const body = table.createTBody();
      for (const row of data.rows) {
        const line = body.insertRow();
        line.append(staffCell(row));
        const weekly = row.weeks?.find(item => item.week === selected);
        for (const [prefix, entry] of [['本月', row], ['本週', weekly]]) {
          const absent = entry ? '待核' : week?.future ? '未到期' : week ? '待核' : '—';
          const sum = hasTimeComponents(entry) ? overviewDuration(entry.totalSeconds, entry.totalHours) : null;
          const totalCell = durationCell(sum, prefix + '打卡＋加成合計', 'total-cell', absent, sum && pending(entry) ? '暫計' : '');
          const gapTime = overviewDuration(entry?.gap?.seconds, entry?.gap?.hours);
          const gap = durationCell(gapTime, prefix + '排班缺口', 'gap-cell', absent, entry?.gap?.estimated ? '暫估' : '');
          if (entry?.gap?.hours > 0) gap.classList.add('has-gap');
          line.append(totalCell, gap);
        }
        const waiting = node('td', withUnit(row.pendingDays, '天'), row.pendingDays > 0 ? 'has-pending' : '');
        waiting.dataset.label = '月待核';
        line.append(waiting);
      }
      wrap.replaceChildren(table);
    }
    if (weeks.length) {
      const label = node('label', '查看週次', 'period-control');
      const select = node('select');
      for (const week of weeks) {
        const option = node('option', '第 ' + week.number + ' 週　' + shortDate(week.start) + '–' + shortDate(week.end) + (week.future ? '（未到期）' : ''));
        option.value = String(week.number); select.append(option);
      }
      select.value = String(selected);
      on(select, 'change', () => { selected = Number(select.value); updateTable(); });
      label.append(select); head.append(label);
    }
    updateTable();
    content.append(head, wrap, node('p', (weeks.length ? '' : '目前沒有每週明細。') +
      '工時四捨五入至整分鐘。排班缺口按同期應上與實際打卡計算，加班加成另計入合計。', 'note'));
    return content;
  }

  function personal(row, initialWeek) {
    page.replaceChildren();
    if (admin) {
      const nav = node('div', null, 'dashboard-nav');
      const back = button(overviewMode === 'leave' ? '‹ 假別總覽' : '‹ 全員總覽', 'back-to-roster');
      on(back, 'click', () => { overview(); focusHeading(); });
      const label = node('label', '查看員工', 'staff-select');
      const picker = node('select');
      data.rows.forEach((staff, index) => {
        const option = node('option', staff.name); option.value = String(index); picker.append(option);
      });
      picker.value = String(data.rows.indexOf(row));
      on(picker, 'change', () => openPerson(data.rows[Number(picker.value)]));
      label.append(picker); nav.append(back, label); page.append(nav);
    } else {
      page.append(switcher([['hours', '我的工時'], ['leave', '我的假別']], overviewMode, mode => {
        overviewMode = mode;
        personal(row, selected);
      }));
    }
    if (overviewMode === 'leave') {
      page.append(personalLeaveView(row, data.leaveRegisterStatus, data.historyStatus));
      return;
    }
    const cover = node('div', null, 'personal-cover');
    const heading = node('div', null, 'cover-title');
    const month = /^(\d{4})\/(\d{2})\//.exec(data.period);
    heading.append(node('p', month ? month[1] + ' 年 ' + Number(month[2]) + ' 月' : '月累計', 'cover-period'),
      node('h2', row.name + '的工時地圖'), node('p', stamp(data), 'cutoff'));
    const stage = scene();
    cover.append(heading, stage);
    const body = node('div', null, 'dashboard-body');
    const card = node('section', null, 'week-card');
    const header = node('div', null, 'section-heading');
    header.append(node('h3', '每週里程碑'), node('small', '週合計（小時）'));
    card.append(header);
    const route = node('div', null, 'week-route');
    const detail = node('div', null, 'week-detail');
    detail.id = 'selected-week-detail'; detail.hidden = true; detail.setAttribute('aria-live','polite');
    const leavePanel = node('section', null, 'week-leave');
    const leaveHeader = node('div', null, 'week-leave-header');
    const weekLabel = node(weeks.length ? 'label' : 'strong', '當週特休');
    const weekPicker = node('select');
    weekPicker.id = 'leave-report-week';
    leaveHeader.append(weekLabel);
    if (weeks.length) {
      weekLabel.htmlFor = weekPicker.id;
      for (const week of weeks) {
        const option = node('option', '第 ' + week.number + ' 週 · ' + shortDate(week.start) + '–' + shortDate(week.end));
        option.value = String(week.number);
        weekPicker.append(option);
      }
      leaveHeader.append(weekPicker);
    }
    const leaveContent = node('div', null, 'week-leave-content');
    leaveContent.setAttribute('aria-live', 'polite');
    leavePanel.append(leaveHeader, leaveContent);
    function showLeave(week) {
      if (week) weekPicker.value = String(week.number);
      const {days, note} = weeklyAnnualLeave(row, week);
      leaveContent.replaceChildren();
      if (days.size) {
        const list = node('ul');
        for (const [date, day] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
          const item = node('li');
          const weekday = '日一二三四五六'[new Date(date.replaceAll('/', '-') + 'T00:00:00Z').getUTCDay()];
          const duration = day.seconds == null ? '時數待核對' : durationLabel(day.seconds) + (day.pending ? '（待核對）' : '');
          item.append(node('span', shortDate(date) + '（' + weekday + '）'), node('strong', duration));
          list.append(item);
        }
        leaveContent.append(list);
      }
      if (note) leaveContent.append(node('p', note));
    }
    showLeave(weeks.find(week => week.number === (initialWeek ?? selected)) ?? weeks[0]);
    let open = null;
    function show(week, entry, control, expand = open !== week.number) {
      for (const item of route.children) item.setAttribute('aria-pressed', String(expand && item === control));
      open = expand ? week.number : null;
      if (expand) { selected = week.number; showLeave(week); }
      detail.hidden = !expand;
      detail.replaceChildren();
      if (!expand) return;
      detail.append(node('h4', '第 ' + week.number + ' 週　' + shortDate(week.start) + '–' + shortDate(week.end)));
      if (entry) detail.append(detailsList(entry));
      else detail.append(node('p', week.future ? '這一週尚未到期。' : '當週資料尚待核對。'));
    }
    for (const week of weeks) {
      const entry = row.weeks?.find(item => item.week === week.number);
      const sum = total(entry);
      const unresolved = entry && (!sum || !entry.gap || pending(entry) || /待|缺|暫|未/.test(entry.status));
      const state = week.future ? 'future' : !entry ? 'missing' : unresolved ? 'pending' : 'done';
      const control = button('', 'week-node');
      control.dataset.state = state;
      control.setAttribute('aria-pressed','false'); control.setAttribute('aria-controls',detail.id);
      const icon = node('span', null, 'node-icon');
      const sprite = week.future ? (week === weeks.at(-1) ? 'castle' : 'future') : 'pending';
      icon.append(image(state === 'done' ? './assets/star.png' : game + sprite + '.png'));
      control.append(icon, node('span', '第 ' + week.number + ' 週', 'node-label'),
        node('strong', week.future ? '未到期' : sum?.value ?? '待核', 'node-total'));
      if (entry?.gap?.hours > 0) {
        control.append(node('span', (entry.gap.estimated ? '暫估' : '') + '缺 ' + gapMinutes(entry) + ' 分', 'node-gap'));
      } else if (unresolved && sum) {
        control.append(node('span', entry.pendingDays > 0 ? '待核 ' + entry.pendingDays + ' 天' : '待核對', 'node-gap'));
      }
      on(control, 'click', () => show(week, entry, control));
      route.append(control);
      if (initialWeek === week.number) show(week, entry, control);
    }
    if (weeks.length) card.append(route, detail);
    else card.append(node('p','目前沒有每週明細。','note'));
    on(weekPicker, 'change', () => {
      const week = weeks[weekPicker.selectedIndex];
      const entry = row.weeks?.find(item => item.week === week.number);
      show(week, entry, route.children[weekPicker.selectedIndex], true);
    });
    const actions = node('div', null, 'game-actions');
    function overtimeButton() {
      const control = button('', 'overtime-button');
      control.setAttribute('aria-label','加班（播放金幣花灑與問號動畫）');
      control.append(image(game + 'coin.png'), document.createTextNode('加班'));
      on(control, 'click', () => playOvertime(stage));
      return control;
    }
    actions.append(overtimeButton()); card.append(actions);
    body.append(monthlyCard(row, overtimeButton(), leavePanel), personalLeave(row.leave, on, () => {
      overviewMode='leave';
      openPerson(row);
    }), card); page.append(cover, body);
  }

  if (admin) overview();
  else personal(data.rows[0], null);
}
