import { durationLabel, leaveOverviewView, personalLeaveView } from './leave-views.mjs?v=live-report-1';
import { createScheduleImport } from './schedule-import.mjs?v=review-fixes-1';
import { annualBalanceDays, isCreditableLeave, usesPersonalLeaveDay } from './leave-categories.mjs?v=hourly-agreement-1';

const numeric = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const numericPercent = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 1 });
const known = value => Number.isFinite(value) && value >= 0;
const dayMs = 86_400_000;
const displayedLeaveDaySeconds = 8 * 3600;
const pendingLeaveTime = '請假時數待核對';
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
  if (!Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.005) return '少於 0.01';
  return numeric.format(value);
}

function withUnit(value, unit) {
  return Number.isFinite(value) ? amount(value) + ' ' + unit : '—';
}

function clockDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours + ' 小時 ' + minutes + ' 分 ' + (seconds % 60) + ' 秒';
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

function durationCell(duration, label, className, noValue) {
  const cell = node('td', null, className);
  cell.dataset.label = label;
  if (!duration) {
    cell.textContent = noValue;
    return cell;
  }
  if (duration.approximate) cell.append('約 ');
  cell.append(durationClock(duration.hours, duration.minutes));
  if (!duration.hours && !duration.minutes) cell.classList.add('zero-duration');
  return cell;
}

function gapMinutes(gap) {
  if (!gap) return null;
  const { hours, seconds } = gap;
  if (Number.isSafeInteger(seconds)) return (gap.estimated ? '約 ' : '') + amount(seconds / 60);
  return '約 ' + amount(hours * 60);
}

function weekHeading(week) {
  const start = shortDate(week.start);
  const dates = week.start === week.end ? start : start + '–' + shortDate(week.end);
  return '第 ' + week.number + ' 週　' + dates;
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
      const response = await fetch(game + 'overtime.gif?v=3s-1', { cache: 'force-cache' });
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
    await new Promise(resolve => setTimeout(resolve, reducedMotion ? 1600 : 3000));
  } catch (error) {
    console.warn('Overtime animation unavailable', error);
  } finally {
    playback.remove();
    if (clipUrl) URL.revokeObjectURL(clipUrl);
  }
}

function reportFacts(values) {
  const details = node('dl', null, 'report-facts');
  for (const [label, value] of values) {
    const pair = node('div');
    pair.append(node('dt', label), node('dd', value));
    details.append(pair);
  }
  return details;
}

function gapDurationText(gap) {
  const time = gap && overviewDuration(gap.seconds, gap.hours);
  if (!time) return '待核對';
  return (gap.estimated || time.approximate ? '約 ' : '') + time.hours + ' 小時 ' + time.minutes + ' 分';
}

function confirmedDailyLeave(entry) {
  return entry.date && (!entry.end || entry.end === entry.date) &&
    (isCreditableLeave(entry.category) || entry.confirmedOther) &&
    ['已登錄', '僅登錄', '已核對', '待核對：假別細分'].includes(entry.status) && known(entry.minutes);
}

function recordedLeaveCategory(category) {
  return category === '特別休假' ? '特休' : category;
}

function annualDaySeconds(row, record) {
  if (record && Object.hasOwn(record,'contractMinutes')) {
    return record.contractMinutes == null ? null : record.contractMinutes * 60;
  }
  return usesPersonalLeaveDay(row.type) ? null : displayedLeaveDaySeconds;
}

function missingMonthlyLeave(daysByCategory, recordedSeconds, secondsPerAnnualDay) {
  return Object.entries(daysByCategory ?? {}).some(([category, days]) => {
    if (!(days > 0)) return false;
    const seconds = recordedSeconds.get(category) ?? 0;
    if (!seconds) return true;
    const daySeconds = category === '特休' ? secondsPerAnnualDay : displayedLeaveDaySeconds;
    return days * daySeconds - seconds > 1;
  });
}

function weeklyLeaveGap(week, entries, through) {
  const gap = week.gap;
  if (!gap || gap.seconds === 0) return gap;
  if (!entries || !through || week.end > through) return null;
  let seconds = gap.seconds ?? Math.round(gap.hours * 3600);
  for (const entry of entries) {
    const end = entry.end || entry.date;
    if (entry.date > week.end || end && end < week.start) continue;
    if (entry.date < week.start || end > week.end || !confirmedDailyLeave(entry)) return null;
    seconds -= Math.round(entry.minutes * 60);
  }
  seconds = Math.max(0, seconds);
  return { seconds, hours: seconds / 3600, estimated: gap.estimated || gap.seconds == null };
}

function weeklyBadge(row) {
  if (!total(row) || !row.leaveGap || row.leaveGap.estimated ||
      !known(row.scheduled) || !known(row.actual)) {
    return ['pending', '待核對'];
  }
  const surplus = Math.round((row.actual - row.scheduled) * 3600);
  const seconds = surplus > 0 ? surplus : -row.leaveGap.seconds;
  if (!seconds) return ['balanced', '0'];
  const {hours, minutes} = overviewDuration(Math.abs(seconds));
  const duration = [hours && hours + ' 小時', minutes && minutes + ' 分'].filter(Boolean).join(' ') || '不到 1 分';
  return seconds > 0 ? ['surplus', '+' + duration] : ['shortfall', '−' + duration];
}

function weekHours(hours) {
  if (!known(hours)) return '—';
  return clockDuration(Math.round(hours * 3600)).replace(/ 0 秒$/, '').replace(/ 0 分$/, '');
}

function detailsList(row) {
  return reportFacts([
    ['應上時數', weekHours(row.scheduled)],
    ['實際打卡', weekHours(row.actual)],
    ['加班加成', weekHours(row.premium)],
    ['打卡＋加成合計', total(row)?.detail ?? '—'],
    ['打卡與應上差額', Number.isFinite(row.difference)
      ? (row.difference < 0 ? '少 ' : row.difference > 0 ? '多 ' : '') + weekHours(Math.abs(row.difference)) : '—'],
    ['本週缺口（未扣請假）', gapDurationText(row.gap)],
    ['本週缺口（含特休）', gapDurationText(row.leaveGap)],
  ]);
}

const missingPunchReason = '上下班打卡不完整';

// Single missing punches already have shift links and a weekly explanation.
function hasDailyError(day) {
  return Boolean(day.review && day.review !== missingPunchReason);
}

export function withMonthlyLeave(row, period) {
  const match = /^(\d{4}\/\d{2})\/01\s*～\s*(\d{4}\/\d{2}\/\d{2})$/.exec(period);
  const month = match?.[1], cutoff = match?.[2];
  const withinMonth = month && cutoff.startsWith(month + '/');
  const monthlyHistory = row.monthlyHistory?.map(record => ({...record,
    annualDaySeconds: annualDaySeconds(row, record),
  }));
  const history = withinMonth && monthlyHistory?.find(record => record.month === month);
  const register = row.leaveRegister;
  const asOf = register?.annual?.asOf;
  let entries;
  let incomplete = false;
  if (withinMonth) {
    if (history) entries = history.entries;
    else if (asOf?.startsWith(month + '/')) {
      incomplete = asOf < cutoff;
      entries = register.records.filter(entry => entry.kind === '登錄' && (!entry.start || entry.start <= asOf))
        .map(entry => ({ ...entry, date: entry.start }));
    }
  }

  const recordedSeconds = new Map();
  let annualLeaveSeconds = 0;
  let hasAnnualEntry = false;
  let leaveSeconds = 0;
  for (const entry of entries ?? []) {
    if (entry.date && (entry.end || entry.date) < month + '/01') continue;
    const inReport = !entry.date || entry.date <= cutoff;
    if (inReport && recordedLeaveCategory(entry.category) === '特休' && entry.minutes !== 0) hasAnnualEntry = true;
    if (!confirmedDailyLeave(entry)) {
      if (inReport) incomplete = true;
      continue;
    }
    const seconds = Math.round(entry.minutes * 60);
    const category = recordedLeaveCategory(entry.category);
    if (entry.date.startsWith(month + '/')) {
      recordedSeconds.set(category, (recordedSeconds.get(category) ?? 0) + seconds);
    }
    if (inReport) {
      leaveSeconds += seconds;
      if (category === '特休') annualLeaveSeconds += seconds;
    }
  }

  let missingAgreement = false;
  const annualSecondsPerDay = annualDaySeconds(row, history);
  if (withinMonth) {
    // Attendance counts leave on unworked days only, through this report's cutoff.
    // Its 8-hour day provides separate lower bounds for annual and other leave.
    const attendanceAnnualSeconds = Math.round((row.attendance?.annual ?? 0) * displayedLeaveDaySeconds);
    const attendanceOtherSeconds = Math.round((row.attendance?.other ?? 0) * displayedLeaveDaySeconds);
    missingAgreement = annualSecondsPerDay === null && (history?.days?.特休 > 0 || hasAnnualEntry || attendanceAnnualSeconds > 0);
    const annualMismatch = history?.contractMinutes > 0 && known(history.days?.特休) &&
      Math.round(history.days.特休 * annualSecondsPerDay) !== (recordedSeconds.get('特休') ?? 0);
    incomplete ||= missingAgreement || annualMismatch || missingMonthlyLeave(history?.days, recordedSeconds, annualSecondsPerDay) ||
      attendanceAnnualSeconds > annualLeaveSeconds ||
      attendanceOtherSeconds > leaveSeconds - annualLeaveSeconds;
  }

  const preLeaveGap = row.gap ?? null;
  let gap = !incomplete && preLeaveGap?.seconds === 0 ? preLeaveGap : null;
  if (!incomplete && preLeaveGap && entries) {
    const seconds = preLeaveGap.seconds == null ? null : Math.max(0, preLeaveGap.seconds - leaveSeconds);
    const hours = seconds == null ? Math.max(0, preLeaveGap.hours - leaveSeconds / 3600) : seconds / 3600;
    gap = { hours, seconds, estimated: hours > 0 && preLeaveGap.estimated };
  }
  const appliedLeaveSeconds = gap && entries
    ? Math.min(leaveSeconds, preLeaveGap.seconds ?? Math.round(preLeaveGap.hours * 3600)) : null;
  const onlyMonthlyTotals = history && !history.entries.length &&
    Object.values(history.days ?? {}).some(days => days === null || days > 0);
  const through = history || !asOf || asOf >= cutoff ? cutoff : asOf;
  const weeks = row.weeks?.map(week => {
    const missingPunch = row.dailyAttendance?.find(day => day.date >= week.start && day.date <= week.end &&
      (day.review || day.shifts.some(([start, end]) => Boolean(start) !== Boolean(end))));
    if (!week.gap || week.hoursUnderReview || /待|缺|暫|未/.test(week.status) || missingPunch) {
      const reviewReason = missingPunch ? shortDate(missingPunch.date) + ' ' + (missingPunch.review || missingPunchReason) + '。'
        : row.dailyNotice ? row.dailyNotice + '。'
        : /待|缺|暫|未/.test(week.status) ? week.status : '排班或打卡資料待核對。';
      return { ...week, difference: null, gap: null, leaveGap: null, reviewReason };
    }
    return { ...week, leaveGap: weeklyLeaveGap(week, onlyMonthlyTotals ? null : entries, through) };
  });
  const flagged = row.dailyAttendance?.find(hasDailyError);
  const monthlyReview = row.dailyNotice || (flagged ? shortDate(flagged.date) + ' ' + flagged.review : '');
  return { ...row, monthlyHistory, monthlyReview, weeks, gap, preLeaveGap, leaveSeconds: entries ? leaveSeconds : null,
    appliedLeaveSeconds, leaveIncomplete: incomplete,
    annualSecondsPerDay, leavePendingReason: incomplete ? (missingAgreement ? '待填約定工時' : pendingLeaveTime) : '' };
}

const attendanceCategories = [
  ['worked', '已上班', '#267a66'], ['annual', '特休', '#377bb1'], ['other', '其他假別', '#9270ac'],
];

export function attendanceSummary(attendance) {
  if (!attendance || ![attendance.target, ...attendanceCategories.map(([key]) => attendance[key])].every(known)) return null;
  const { target, worked, annual, other } = attendance;
  const recognized = worked + annual + other;
  const delta = Math.round((recognized - target) * 1e8) / 1e8;
  const percentage = target > 0 ? recognized / target * 100 : null;
  const slices = attendanceCategories.map(([key, label, color]) => ({label, color, days:attendance[key]}));
  if (delta < 0) slices.push({label:'距應上天數', color:'#dce3e0', days:-delta});
  return {target, recognized, delta, percentage, slices};
}

function attendanceCard({attendance, annualSecondsPerDay}) {
  const data = attendanceSummary(attendance);
  const card = node('section', null, 'attendance-card');
  const summary = node('div', null, 'attendance-summary');
  summary.append(node('h3', '本月出勤達成率'));
  card.append(summary);
  if (!data) {
    summary.append(node('p', '—', 'attendance-empty'));
    return card;
  }
  const chart = node('div', null, 'attendance-chart');
  const ring = node('div', null, 'attendance-ring');
  const center = node('div', null, 'attendance-center');
  if (data.percentage !== null) {
    const segments = [];
    const activeSlices = data.slices.filter(slice => slice.days > 0);
    let position = 0;
    for (const slice of activeSlices) {
      const start = position;
      position += slice.days / Math.max(data.target, data.recognized) * 100;
      segments.push(slice.color + ' ' + start + '% ' + position + '%');
    }
    ring.style.background = activeSlices.length === 1
      ? activeSlices[0].color : 'conic-gradient(' + segments.join(', ') + ')';
    const value = node('b', numericPercent.format(data.percentage), 'attendance-value');
    value.append(node('small', '%'));
    center.append(value, node('span', '達成率'));
  } else {
    center.append(node('b', '—', 'attendance-value'), node('span', '無應上天數'));
  }
  ring.append(center);
  const comparison = node('div', null, 'attendance-comparison');
  const excess = data.delta > 0;
  if (data.delta !== 0) {
    comparison.append(node('p', excess ? '超出應上天數' : '距應上天數'));
    const delta = node('strong', (excess ? '+' : '') + amount(Math.abs(data.delta)), 'attendance-delta');
    if (excess) delta.classList.add('over-target');
    delta.append(node('small', ' 天'));
    comparison.append(delta);
  } else {
    comparison.append(node('strong', data.target ? '已達標' : '無應上天數', 'attendance-met'));
  }
  const baseline = node('dl', null, 'attendance-baseline');
  for (const [label, days] of [['已認列', data.recognized], ['應上班', data.target]]) {
    const pair = node('div'), dd = node('dd');
    dd.append(node('b', amount(days)), ' 天');
    pair.append(node('dt', label), dd);
    baseline.append(pair);
  }
  comparison.append(baseline);
  chart.append(ring, comparison);
  summary.append(chart);
  const breakdown = node('div', null, 'attendance-breakdown');
  const legend = node('dl', null, 'attendance-legend');
  for (const {label, color, days} of data.slices) {
    const item = node('div'), title = node('dt', label), count = node('dd');
    item.style.setProperty('--slice', color);
    count.append(node('b', amount(days)), ' 天');
    item.append(title, count);
    legend.append(item);
  }
  breakdown.append(node('h4', '認列天數明細'), legend);
  if (attendance.annual > 0 && annualSecondsPerDay > 0 && annualSecondsPerDay !== displayedLeaveDaySeconds) {
    breakdown.append(node('p',
      '出勤圖的假別每 ' + durationLabel(displayedLeaveDaySeconds) + ' 折算 1 天。' +
      '特休月結依本月約定工時，每 ' + durationLabel(annualSecondsPerDay) + ' 折算 1 天。', 'note'));
  }
  card.append(breakdown);
  return card;
}

function monthlyCard(row, overtime, stage) {
  const pair = node('div', null, 'work-summary');
  const monthTotal = node('section', null, 'work-total');
  const header = node('div', null, 'work-stat-heading');
  header.append(node('h3', '本月工時合計'));
  const duration = hasTimeComponents(row) ? overviewDuration(row.totalSeconds, row.totalHours) : null;
  header.append(overtime);
  const clock = node('div', null, 'work-clock');
  if (duration) {
    if (duration.approximate) clock.append('約 ');
    clock.append(durationClock(duration.hours, duration.minutes));
  } else clock.textContent = '—';
  const parts = node('dl', null, 'work-components');
  for (const [label, hours] of [['實際打卡', row.actual], ['加班加成', row.premium]]) {
    const value = overviewDuration(null, hours);
    const item = node('div');
    item.append(node('dt', label), node('dd', value ? '約 ' + value.hours + ' 小時 ' + value.minutes + ' 分' : '—'));
    parts.append(item);
  }
  monthTotal.append(header, clock, parts, stage);
  const gap = node('section', null, 'work-gap');
  const gapValue = node('p', null, 'work-gap-value');
  gap.append(node('h3', '本月排班缺口'), gapValue);
  if (row.monthlyReview) {
    gapValue.append(node('strong', '工時待核對', 'work-gap-pending'));
    gap.append(node('p', row.monthlyReview, 'work-gap-note'));
    if (row.leaveIncomplete) gap.append(node('p', row.leavePendingReason, 'work-gap-note'));
  } else if (row.leaveIncomplete) {
    gapValue.append(node('strong', row.leavePendingReason, 'work-gap-pending'));
    const beforeLeave = gapMinutes(row.preLeaveGap);
    if (beforeLeave !== null) gap.append(node('p', '未扣請假：' + beforeLeave + ' 分鐘', 'work-gap-note'));
  } else {
    gapValue.append(node('b', gapMinutes(row.gap) ?? '—'));
    if (row.gap) {
      gapValue.append(' 分鐘');
      const note = row.appliedLeaveSeconds > 0 ? '已扣除請假' : row.gap.seconds === 0 ? '無排班缺口' : '';
      if (note) gap.append(node('p', note, 'work-gap-note'));
    }
  }
  pair.append(monthTotal, gap);
  return pair;
}

const shiftNames = ['早診', '午診', '晚診'];

function missingDailyMessage(data) {
  if (data.dailyStatus === 'invalid') return '每日明細格式或人員對應異常，已停止顯示。';
  if (data.dailyStatus === 'stale') return '每日明細與月報的期間或更新時間不同，請稍後重新整理。';
  return data.dailyStatus === 'unavailable'
    ? '每日明細讀取失敗，請重新整理。' : '本核對期間的每日明細尚未同步完整。';
}

function punchedDuration(shifts) {
  let seconds = 0;
  let recorded = false;
  for (const [start, end] of shifts) {
    if (!start && !end) continue;
    if (!start || !end) return '單邊打卡待核對';
    const values = [start, end].map(raw => {
      const value = String(raw).replace(/\(西醫\)$/, '');
      const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
      return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0) : NaN;
    });
    const elapsed = values[1] - values[0];
    if (!Number.isFinite(elapsed) || elapsed <= 0) return '時間待核對';
    recorded = true;
    seconds += elapsed;
  }
  return recorded ? clockDuration(seconds) : '—';
}

function hasPremium(value) {
  const text = String(value ?? '').trim().replace(/\s+/g, '');
  return !!text && !/^(?:0+(?:\.0+)?|0+:00(?::00)?|(?:0+(?:小時|時|分鐘|分|秒))+)$/.test(text);
}

function dailyAttendance(row, data, premiumOnly = false) {
  const section = node('section', null, 'daily-attendance');
  const title = node('div', null, 'daily-heading');
  const month = /^(\d{4})\/(\d{2})/.exec(data.period);
  const caption = premiumOnly ? '逐日加成明細' : '每日出勤明細';
  title.append(node('h3', caption), node('span', row.name + (month ? '｜' + (Number(month[1])-1911) + ' 年 ' + Number(month[2]) + ' 月' : '')));
  section.append(title);
  if (!row.dailyAttendance?.length) {
    section.append(node('p', missingDailyMessage(data)));
    return section;
  }
  const issue = row.dailyNotice || (row.dailyAttendance.some(day => day.review) ? '有打卡或時數需要核對' : '');
  if (issue) section.append(node('p', issue + '，暫不計算本月缺口。', 'daily-review'));
  const days = premiumOnly ? row.dailyAttendance.filter(day => hasPremium(day.premium)) : row.dailyAttendance;
  if (!days.length) {
    section.append(node('p', row.premium > 0 ? '月報有加成，逐日明細未列出，請核對來源。' : '本期逐日明細沒有加成紀錄。'));
    return section;
  }
  const labels = premiumOnly ? ['日期','出勤項目','實際打卡時間','加成給付時數','假別時數']
    : ['日期','出勤項目',...shiftNames,'總時數','加成給付時數','假別時數'];
  const table = node('table', null, 'daily-table');
  table.setAttribute('aria-label', caption);
  const head = table.createTHead().insertRow();
  for (const label of labels) {
    const th = node('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const day of days) {
    const tr = body.insertRow();
    tr.dataset.date = day.date;
    if (day.review) tr.classList.add('daily-flagged');
    const weekday = new Date(day.date.replaceAll('/', '-') + 'T00:00:00Z').getUTCDay();
    const date = node('th', day.date.slice(5) + '（' + '日一二三四五六'[weekday] + '）');
    date.scope = 'row';
    tr.append(date);
    if (day.review) date.append(node('small', day.review, 'daily-reason'));
    const times = premiumOnly ? [punchedDuration(day.shifts)] : [
      ...day.shifts.map(([a,b]) => (a || b) ? (a || '缺上班') + '–' + (b || '缺下班') : ''), day.hours
    ];
    [day.kind, ...times, day.premium, day.leave].forEach((value, index) => {
      const cell = tr.insertCell();
      cell.dataset.label = labels[index+1];
      if (value == null || value === '') cell.className = 'daily-empty';
      if (index === 0 && value) {
        const badge = node('span', value, 'daily-kind');
        badge.dataset.kind = value;
        cell.append(badge);
      } else {
        cell.textContent = cell.className === 'daily-empty' ? '—' : value;
      }
    });
  }
  section.append(table);
  return section;
}

function monthlyDetails(row, data) {
  const details = node('details', null, 'work-disclosure month-details');
  const facts = reportFacts([['打卡＋加成合計', total(row)?.detail ?? '—']]);
  const heading = node('summary', '工時計算明細');
  const hint = node('small', null, 'work-detail-hint');
  hint.setAttribute('aria-hidden', 'true');
  heading.append(hint);
  details.append(heading, facts, node('p', stamp(data), 'cutoff'), dailyAttendance(row, data));
  return details;
}

function leaveAmount(row, key) {
  const amount = annualBalanceDays(row, key, true);
  return node('span', amount, amount.endsWith(' 天') ? 'leave-days' : 'state-tag');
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

function personalLeave(row, on, openHistory, showFacts) {
  const leave = row.leave;
  const card = node('details', null, 'work-disclosure personal-leave');
  const head = node('summary', '我的特休');
  card.append(head);
  if (!leave) {
    card.append(node('p', '特休資料尚未同步。', 'note'));
    return card;
  }
  head.append(node('small', leaveSettlement(leave.asOf)));
  const summary = node('div', null, 'leave-summary');
  const balances = node('dl', null, 'leave-balances');
  balances.append(leaveFact('剩餘可休', leaveAmount(row, 'remaining')), leaveFact('到期日', leave.expires || '—'));
  const toggle = button('查看特休明細', 'leave-toggle');
  const facts = node('dl', null, 'leave-facts report-facts');
  facts.id = 'personal-leave-facts';
  facts.hidden = !showFacts;
  facts.append(leaveFact('本期起日', leave.start || '—'), leaveFact('本期額度', leaveAmount(row, 'entitlement')),
    leaveFact('已休', leaveAmount(row, 'used')));
  toggle.setAttribute('aria-controls', facts.id);
  toggle.setAttribute('aria-expanded', String(!facts.hidden));
  if (!facts.hidden) toggle.textContent = '收合特休明細';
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

export function renderDashboard(host, data, isActive, schedule) {
  if (!data || !Array.isArray(data.rows) || !data.rows.length ||
      !['employee', 'admin'].includes(data.role) || (data.role === 'employee' && data.rows.length !== 1)) {
    throw new Error('REPORT_FORMAT');
  }
  const admin = data.role === 'admin';
  const prepare = report => ({ ...report, rows: report.rows.map(row => withMonthlyLeave(row, report.period)) });
  data = prepare(data);
  let overviewMode = 'hours';
  let personName;
  let openWeek;
  let leaveViewState;
  let scheduleImport;
  let reviewOnly = false;
  let sortColumn = null;
  let sortAscending = true;
  const leaveFilters = {name: '', category: ''};
  let weeks = reportWeeks(data);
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
    personName = null;
    host.classList.remove('personal-hours');
    const nav = switcher([['hours', '工時總覽'], ['leave', '假別總覽'], ['schedule', '上傳排班表']], overviewMode, mode => {
      overviewMode = mode;
      overview();
    });
    if (overviewMode === 'schedule') {
      scheduleImport ??= createScheduleImport({...schedule, get names() { return data.rows.map(row => row.name); }});
      page.replaceChildren(nav, scheduleImport);
      return;
    }
    page.replaceChildren(nav, overviewMode === 'leave'
      ? leaveOverviewView(data, leaveFilters, on, openPerson) : hoursOverview());
  }

  function reviewList() {
    const section = node('section', null, 'review-list');
    section.append(node('h3', '本期待核對'));
    let count = 0;
    for (const row of data.rows) {
      const items = [];
      function add(label, date, shift) {
        const link = button(label, 'review-item');
        on(link, 'click', () => {
          personal(row, selected);
          const details = page.querySelector('.month-details');
          details.open = true;
          const target = date ? details.querySelector('tr[data-date="' + date + '"] td[data-label="' + shift + '"]') : details.querySelector('summary');
          if (!target) return;
          target.classList.add('review-target');
          target.tabIndex = -1;
          target.focus({preventScroll:true});
          target.scrollIntoView({block:'center'});
        });
        items.push(link);
      }
      if (row.dailyNotice) add(row.dailyNotice);
      for (const day of row.dailyAttendance ?? []) {
        if (hasDailyError(day)) add(shortDate(day.date) + ' ' + day.review, day.date, '出勤項目');
        day.shifts.forEach(([start, end], index) => {
          if (Boolean(start) === Boolean(end)) return;
          const shift = shiftNames[index];
          add(shortDate(day.date) + ' ' + shift + (start ? '缺下班卡' : '缺上班卡'), day.date, shift);
        });
      }
      if (!row.dailyAttendance?.length) add(missingDailyMessage(data));
      if (!items.length && (row.hoursUnderReview || /待核對/.test(row.status))) add(row.status?.includes('待核對') ? row.status : '月報工時待核對');
      if (row.leaveIncomplete) {
        const link = button(row.leavePendingReason, 'review-item');
        on(link, 'click', () => {
          personal(row, selected);
          const card = page.querySelector('.work-gap');
          card.tabIndex = -1;
          card.focus();
        });
        items.push(link);
      }
      for (const week of weeks) {
        if (week.future) continue;
        const entry = row.weeks?.find(item => item.week === week.number);
        if (weeklyBadge(entry)[0] !== 'pending') continue;
        const link = button('第 ' + week.number + ' 週工時待核對', 'review-item');
        on(link, 'click', () => {
          personal(row, week.number);
          const active = page.querySelector('.week-node[aria-pressed="true"]');
          active.focus();
        });
        items.push(link);
      }
      if (!items.length) continue;
      const group = node('div', null, 'review-person');
      group.append(node('strong', row.name), ...items);
      section.append(group);
      count++;
    }
    if (!count) section.append(node('p', '本期沒有待核對項目。'));
    return section;
  }

  function hoursOverview() {
    const content = node('div', null, 'dashboard-body');
    const head = node('div', null, 'overview-head');
    const title = node('div');
    title.append(node('h2', '全員工時總覽'), node('p', stamp(data), 'period-meta'));
    head.append(title);
    const filter = node('label', null, 'review-filter');
    const check = node('input');
    check.type = 'checkbox';
    check.checked = reviewOnly;
    filter.append(check, '只看待核對');
    head.append(filter);
    on(check, 'change', () => {
      reviewOnly = check.checked;
      overview();
      page.querySelector('.review-filter input').focus({preventScroll:true});
    });
    if (reviewOnly) {
      content.append(head, reviewList());
      return content;
    }
    const wrap = node('div', null, 'overview-table-wrap');
    function updateTable(focusSort = false) {
      const week = weeks.find(item => item.number === selected);
      const table = node('table', null, 'overview-table hours-roster');
      table.setAttribute('aria-label', week ? '全員月累計及所選週工時' : '全員整月工時統計');
      const header = table.createTHead();
      const group = header.insertRow();
      const units = header.insertRow();
      const groups = [['姓名', false], ['本月累計', true]];
      if (week) groups.push(['第 ' + week.number + ' 週', true]);
      for (const [groupLabel, grouped] of groups) {
        const th = node('th', groupLabel);
        if (grouped) {
          th.colSpan = 2; th.scope = 'colgroup';
          for (const label of ['打卡＋加成合計', '排班缺口']) {
            const column = units.cells.length;
            const active = column === sortColumn;
            const metric = node('th');
            metric.scope = 'col';
            if (active) metric.setAttribute('aria-sort', sortAscending ? 'ascending' : 'descending');
            const control = button(null, 'hours-sort');
            const action = active && sortAscending ? '由大到小' : '由小到大';
            control.setAttribute('aria-label', groupLabel + ' ' + label + '，' + action + '排序');
            control.title = action + '排序';
            const arrow = node('span', active ? (sortAscending ? '↑' : '↓') : '↕');
            arrow.setAttribute('aria-hidden', 'true');
            control.append(node('span', groupLabel, 'sort-period'), label, ' ', arrow);
            on(control, 'click', () => {
              sortAscending = column !== sortColumn || !sortAscending;
              sortColumn = column;
              updateTable(true);
            });
            metric.append(control);
            units.append(metric);
          }
        } else { th.rowSpan = 2; th.scope = 'col'; }
        group.append(th);
      }
      const body = table.createTBody();
      const rows = [];
      for (const row of data.rows) {
        const line = node('tr');
        const durations = [];
        line.append(staffCell(row));
        const weekly = row.weeks?.find(item => item.week === selected);
        const periods = [['本月', row]];
        if (week) periods.push(['本週', weekly]);
        for (const [prefix, entry] of periods) {
          const absent = !entry && week?.future ? '未到期' : '—';
          const sum = hasTimeComponents(entry) ? overviewDuration(entry.totalSeconds, entry.totalHours) : null;
          const totalCell = durationCell(sum, prefix + '打卡＋加成合計', 'total-cell', absent);
          const gapTime = overviewDuration(entry?.gap?.seconds, entry?.gap?.hours);
          if (gapTime && entry.gap.estimated) gapTime.approximate = true;
          const pendingWeek = prefix === '本週' && week && !week.future && weeklyBadge(entry)[0] === 'pending';
          const gap = durationCell(gapTime, prefix + '排班缺口', 'gap-cell', pendingWeek ? '待核對' : absent);
          if (prefix === '本月' && entry.leaveIncomplete) {
            gap.replaceChildren(node('strong', entry.leavePendingReason, 'work-gap-pending'));
            if (entry.preLeaveGap) {
              gap.append(node('br'), node('small', '未扣請假：' + gapDurationText(entry.preLeaveGap), 'work-gap-note'));
            }
          }
          if (pendingWeek && gapTime) gap.append(node('br'), node('small', '週差額待核對'));
          if (entry?.gap?.hours > 0) gap.classList.add('has-gap');
          line.append(totalCell, gap);
          durations.push(sum, gapTime);
        }
        const value = durations[sortColumn];
        rows.push({ line, minutes: value ? value.hours * 60 + value.minutes : null });
      }
      if (sortColumn !== null) {
        rows.sort((a, b) => {
          if (a.minutes === b.minutes) return 0;
          if (a.minutes === null) return 1;
          if (b.minutes === null) return -1;
          return sortAscending ? a.minutes - b.minutes : b.minutes - a.minutes;
        });
      }
      for (const row of rows) body.append(row.line);
      wrap.replaceChildren(table);
      if (focusSort) units.cells[sortColumn].querySelector('button').focus({preventScroll:true});
    }
    {
      const label = node('label', '查看期間', 'period-control');
      const select = node('select');
      const month = node('option', '整月統計　' + data.period);
      month.value = 'month';
      select.append(month);
      for (const week of weeks) {
        const option = node('option', weekHeading(week) + (week.future ? '（未到期）' : ''));
        option.value = String(week.number); select.append(option);
      }
      select.value = selected === null ? 'month' : String(selected);
      on(select, 'change', () => {
        selected = select.value === 'month' ? null : Number(select.value);
        if (selected === null && sortColumn >= 2) sortColumn -= 2;
        updateTable();
      });
      label.append(select); head.append(label);
    }
    updateTable();
    content.append(head, wrap, node('p', (weeks.length ? '' : '目前沒有每週明細。') +
      '本月缺口依同期已確認的可抵扣假別計算。每週缺口依應上與打卡時數計算。', 'note'));
    return content;
  }

  function personal(row, initialWeek, previous = {}) {
    personName = row.name;
    openWeek = null;
    leaveViewState = previous.leaveViewState ?? {};
    host.classList.toggle('personal-hours', overviewMode === 'hours');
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
      page.append(personalLeaveView(row, data.leaveRegisterStatus, data.historyStatus, leaveViewState));
      return;
    }
    const cover = node('div', null, 'work-cover');
    const heading = node('div', null, 'work-person');
    const month = /^(\d{4})\/(\d{2})\//.exec(data.period);
    heading.append(node('h2', row.name + '的工時地圖'), node('span', row.type, 'work-type'));
    const date = node('div', null, 'work-period');
    date.append(node('strong', month ? month[1] + ' 年 ' + Number(month[2]) + ' 月' : '月累計'),
      node('span', '核對期間 ' + data.period));
    const stage = scene();
    cover.append(heading, date);
    const body = node('div', null, 'work-body');
    const card = node('section', null, 'week-card');
    const header = node('div', null, 'section-heading');
    header.append(node('h3', '每週里程碑'), node('small', '週合計（小時）'));
    card.append(header);
    const route = node('div', null, 'week-route');
    const detail = node('div', null, 'week-detail');
    detail.id = 'selected-week-detail'; detail.hidden = true; detail.setAttribute('aria-live','polite');
    function show(week, entry, control, expand = openWeek !== week.number) {
      for (const item of route.children) item.setAttribute('aria-pressed', String(expand && item === control));
      openWeek = expand ? week.number : null;
      if (expand) selected = week.number;
      detail.hidden = !expand;
      detail.replaceChildren();
      if (!expand) return;
      detail.append(node('h4', weekHeading(week)));
      if (entry) {
        if (weeklyBadge(entry)[0] === 'pending') {
          const reason = entry.reviewReason || (!total(entry) ? '打卡與加成合計待核對。' : '扣除請假後的週差額待核對。');
          detail.append(node('p', reason));
        }
        detail.append(detailsList(entry));
      } else detail.append(node('p', week.future ? '這一週尚未到期。' : '本週工時資料待核對。'));
    }
    for (const week of weeks) {
      const entry = row.weeks?.find(item => item.week === week.number);
      const sum = total(entry);
      const [kind, label] = weeklyBadge(entry);
      const state = week.future ? 'future' : !entry ? 'missing' : kind === 'pending' ? 'pending' : 'done';
      const control = button('', 'week-node');
      control.dataset.state = state;
      control.setAttribute('aria-pressed','false'); control.setAttribute('aria-controls',detail.id);
      const icon = node('span', null, 'node-icon');
      const sprite = week.future ? (week === weeks.at(-1) ? 'castle' : 'future') : 'pending';
      icon.append(image(state === 'done' ? './assets/star.png' : game + sprite + '.png'));
      control.append(icon, node('span', '第 ' + week.number + ' 週', 'node-label'),
        node('strong', week.future ? '未到期' : sum?.value ?? '—', 'node-total'));
      if (!week.future) {
        control.append(node('span', label, 'node-gap badge-' + kind));
      }
      on(control, 'click', () => show(week, entry, control));
      route.append(control);
      if (initialWeek === week.number) show(week, entry, control);
    }
    if (weeks.length) card.append(route, detail);
    else card.append(node('p','目前沒有每週明細。','note'));
    const premiumPanel = node('div', null, 'premium-panel');
    premiumPanel.id = 'premium-details';
    premiumPanel.hidden = !previous.overtime;
    if (previous.overtime) premiumPanel.append(dailyAttendance(row, data, true));
    function overtimeButton() {
      const control = button('', 'overtime-button');
      control.setAttribute('aria-label','加班：展開或收合逐日加成明細');
      control.setAttribute('aria-controls', premiumPanel.id);
      control.setAttribute('aria-expanded', String(!premiumPanel.hidden));
      control.append(image(game + 'coin.png'), document.createTextNode('加班'));
      on(control, 'click', () => {
        premiumPanel.hidden = !premiumPanel.hidden;
        control.setAttribute('aria-expanded', String(!premiumPanel.hidden));
        if (premiumPanel.hidden) return;
        if (!premiumPanel.childElementCount) premiumPanel.append(dailyAttendance(row, data, true));
        void playOvertime(stage);
        premiumPanel.scrollIntoView({block:'nearest'});
      });
      return control;
    }
    const disclosures = node('div', null, 'work-disclosures');
    disclosures.append(monthlyDetails(row, data), personalLeave(row, on, () => {
      overviewMode='leave';
      openPerson(row);
    }, previous.leaveFacts));
    body.append(attendanceCard(row), monthlyCard(row, overtimeButton(), stage), premiumPanel, disclosures, card);
    page.append(cover, body);
  }

  if (admin) overview();
  else personal(data.rows[0], null);

  return {update(next) {
    if (data.role !== next.role || (!admin && data.rows[0].name !== next.rows[0]?.name)) return false;
    const updated = prepare(next);
    const newWeeks = reportWeeks(updated);
    data = updated;
    weeks = newWeeks;
    if (selected !== null && !weeks.some(week => week.number === selected)) {
      selected = null;
      if (sortColumn >= 2) sortColumn -= 2;
    }
    // Keep the live file picker, draft and any in-flight Drive operation mounted.
    if (overviewMode === 'schedule') return true;
    const row = data.rows.find(staff => staff.name === personName);
    const restore = rememberPage(page);
    if (row) personal(row, openWeek, {leaveViewState,
      leaveFacts: !!page.querySelector('#personal-leave-facts:not([hidden])'),
      overtime: !!page.querySelector('#premium-details:not([hidden])')});
    else overview();
    restore();
    return true;
  }};
}

function rememberPage(page) {
  const disclosureKey = item => [item.closest('.lv-person')?.querySelector('.lv-person-link')?.getAttribute('aria-label'),
    item.dataset.disclosure ?? item.querySelector('summary')?.firstChild?.textContent].join('|');
  const opened = new Set([...page.querySelectorAll('details[open]')].map(disclosureKey));
  const active = document.activeElement;
  const controls = 'button,input,select,summary,a,[tabindex]';
  function controlKey(el) {
    if (el.id) return el.id;
    if (el.tagName === 'SUMMARY') return disclosureKey(el.parentElement);
    return [el.tagName, el.className, el.getAttribute('aria-label') ??
      (el.matches('input,select') ? el.closest('label')?.firstChild?.textContent : el.textContent)].join('|');
  }
  const key = page.contains(active) && active.matches(controls) ? controlKey(active) : null;
  const scroll = window.scrollY;
  const selection = active?.type === 'search' ? [active.selectionStart, active.selectionEnd] : null;
  return () => {
    for (const item of page.querySelectorAll('details')) item.open = opened.has(disclosureKey(item));
    const target = key && [...page.querySelectorAll(controls)].find(el => controlKey(el) === key);
    if (target) {
      target.focus({preventScroll:true});
      if (selection) target.setSelectionRange(...selection);
    }
    window.scrollTo({top:scroll,behavior:'instant'});
  };
}
