import { reportCategories, monthlyCategories } from './leave-categories.mjs?v=hourly-agreement-1';

const prefix = '診所月累計工時查詢・';
const overview = prefix + '全員總覽';
const mime = 'application/vnd.google-apps.spreadsheet';
const columns = {
  name: '員工',
  type: '類型',
  scheduled: '應上班 h',
  actual: '實際打卡 h',
  premium: '加班加成 h',
  difference: '實際－應上 h',
  status: '核對狀態',
};
const legacyReviewHeader = '待核天數';
const weekHeaders = ['員工', '週次', '起日', '迄日', '應上班 h', '實際打卡 h', '加班加成 h', '差額 h', '核對狀態'];
const leaveHeaders = ['姓名', '特休結算日', '本期特休起日', '本期特休額度（分鐘）', '本期已休（分鐘）', '剩餘特休（分鐘）', '特休到期日'];
const attendanceHeaders = ['姓名','本月應上班天數','已上班天數','特休認列天數','其他假別認列天數'];
const preciseTotalHeader = '打卡＋加成合計（時:分:秒）';
const registerHeaders = ['姓名', '資料種類', '假別', '案件編號', '開始日期', '結束日期', '已休天數', '本期或本次額度', '剩餘天數', '已登錄分鐘', '狀態', '資料截至日'];

export const REPORT_SCOPES = [
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
].join(' ');

const messages = {
  config: '查詢服務尚未完成設定。',
  auth: '登入已失效，請重新登入。',
  forbidden: '目前帳號沒有查詢權限，或未授予必要權限。',
  unavailable: '目前沒有可確認為此帳號的查詢檔，請向管理者確認。',
  ambiguous: '查詢檔無法唯一確認，請聯絡管理者。',
  format: '查詢資料尚未就緒或格式已變動，請聯絡管理者。',
  service: '目前無法連線至 Google，請稍後再試。',
};
export class HoursReportError extends Error {
  constructor(code) {
    super(messages[code]);
    this.name = 'HoursReportError';
    this.code = code;
  }
}

async function readGoogle(url, accessToken, signal, optionalRange) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + accessToken },
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
    });
  } catch (error) {
    if (signal?.aborted || error.name === 'AbortError') throw error;
    throw new HoursReportError('service');
  }
  if (response.status === 401) throw new HoursReportError('auth');
  if (response.status === 403) throw new HoursReportError('forbidden');
  if (response.status === 404) throw new HoursReportError('unavailable');
  if (optionalRange && response.status === 400) {
    const body = await response.json().catch(() => ({}));
    if (body.error?.status === 'INVALID_ARGUMENT' && body.error.message === 'Unable to parse range: ' + optionalRange) return null;
  }
  if (!response.ok) throw new HoursReportError('service');
  return response.json();
}

async function fingerprint(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyOverviewReader(accessToken, readerFingerprint, signal) {
  if (!readerFingerprint) throw new HoursReportError('forbidden');
  const about = await readGoogle('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', accessToken, signal);
  const reader = about.user?.permissionId;
  if (typeof reader !== 'string' || !reader || await fingerprint(reader) !== readerFingerprint) {
    throw new HoursReportError('forbidden');
  }
}

async function findReport(accessToken, issuer, adminFingerprint, readerFingerprint, signal) {
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.search = new URLSearchParams({
    q: `trashed = false and mimeType = '${mime}' and name contains '${prefix}'`,
    fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,trashed,owners(permissionId),ownedByMe,shortcutDetails)',
    spaces: 'drive', corpora: 'user', pageSize: '100',
  }).toString();
  const personal = [];
  const administrators = [];
  const seenPages = new Set();
  const seenFiles = new Set();
  for (;;) {
    const page = await readGoogle(url, accessToken, signal);
    if (page.incompleteSearch || !Array.isArray(page.files)) throw new HoursReportError('service');
    for (const file of page.files) {
      if (!file.name?.startsWith(prefix) || file.mimeType !== mime || file.trashed !== false ||
          file.shortcutDetails || !/^[\w-]+$/.test(file.id ?? '') || file.owners?.length !== 1) continue;
      const owner = file.owners[0]?.permissionId;
      if (typeof owner !== 'string' || !owner || await fingerprint(owner) !== issuer) continue;
      if (seenFiles.has(file.id)) continue;
      seenFiles.add(file.id);
      if (file.name === overview) {
        if (await fingerprint(file.id) !== adminFingerprint) {
          throw new HoursReportError('forbidden');
        }
        if (file.ownedByMe !== true) {
          // Verify the signed-in account itself. A reader does not need to enumerate the file's ACL.
          await verifyOverviewReader(accessToken, readerFingerprint, signal);
        }
        administrators.push(file);
      } else if (file.ownedByMe === false && file.name.length > prefix.length) {
        personal.push(file);
      }
    }
    if (!page.nextPageToken) break;
    if (seenPages.has(page.nextPageToken)) throw new HoursReportError('service');
    seenPages.add(page.nextPageToken);
    url.searchParams.set('pageToken', page.nextPageToken);
  }
  if (administrators.length === 1 && personal.length === 0) {
    return {role: 'admin', file: administrators[0]};
  }
  if (administrators.length === 0 && personal.length === 1) {
    return {role: 'employee', file: personal[0]};
  }
  throw new HoursReportError(administrators.length + personal.length ? 'ambiguous' : 'unavailable');
}

function invalid() { throw new HoursReportError('format'); }

function displayMetric(value) {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) return number;
  }
  if (/^(待|未|缺|暫)/.test(text)) return text;
  return invalid();
}

function reportDate(value) {
  if (typeof value !== 'string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(value)) invalid();
  const iso = value.replaceAll('/', '-');
  const date = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) invalid();
  return value;
}

const isDuration = value => Number.isFinite(value) && value >= 0;

function combinedSeconds(actual, premium) {
  if (!isDuration(actual) || !isDuration(premium)) return null;
  const seconds = Math.round((actual + premium) * 3600);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

// The monthly source is displayed to hundredths of an hour (half a display unit is 18 seconds).
const matchesDisplayed = (hours, displayed) => Math.abs(hours - displayed) <= 0.00500001;

function sourceSeconds(value, totalHours) {
  if (totalHours === null || typeof value !== 'string') return null;
  const duration = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(value);
  if (!duration) return null;
  const seconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  return Number.isSafeInteger(seconds) && matchesDisplayed(seconds / 3600, totalHours) ? seconds : null;
}

function scheduleGap(row, exact, pending = row.hoursUnderReview) {
  const {scheduled, actual, status} = row;
  if (!isDuration(scheduled) || !isDuration(actual) ||
      /缺班表|未載入完整日期|分頁或輸入資料|週別來源/.test(status)) return null;
  const hours = Math.max(0, scheduled - actual);
  if (!exact) {
    // Both monthly display values may be rounded by up to 0.005 h. A clear surplus guarantees zero.
    const certainZero = actual - scheduled > .01000001;
    return {hours, seconds: certainZero ? 0 : null, estimated: pending && hours > 0};
  }
  const seconds = Math.round(hours * 3600);
  if (!Number.isSafeInteger(seconds)) return null;
  return {hours: seconds / 3600, seconds, estimated: pending && seconds > 0};
}

function hoursUnderReview(status, cells, legacyIndex) {
  if (legacyIndex < 0) return !['相符', '已核對', '實際高於排班', '實際低於排班'].includes(status);
  // A missing schedule can coexist with either complete or incomplete punches.
  const legacyValue = displayMetric(cells[legacyIndex]);
  return legacyValue !== 0 || (status !== '待核對：缺班表' && /待|缺|暫|未/.test(status));
}

function coversMonth(weeks, periodStart, periodEnd) {
  if (weeks[0]?.start !== periodStart || weeks.at(-1)?.end !== periodEnd) return false;
  const utc = date => Date.parse(date.replaceAll('/', '-') + 'T00:00:00Z');
  return weeks.every((week, i) => i === 0 || utc(week.start) - utc(weeks[i - 1].end) === 86400000);
}

function monthlySecondsFromWeeks(row) {
  if (row.totalHours === null) return null;
  let actual = 0;
  let premium = 0;
  for (const week of row.weeks) {
    if (week.totalSeconds === null) return null;
    actual += week.actual;
    premium += week.premium;
  }
  const seconds = combinedSeconds(actual, premium);
  if (seconds === null || !matchesDisplayed(actual, row.actual) || !matchesDisplayed(premium, row.premium) ||
      !matchesDisplayed(seconds / 3600, row.totalHours)) return null;
  return seconds;
}

function attachWeeks(rows, table, period, hasPreciseSource) {
  if (!table.some(row => row.some(cell => cell != null && cell !== ''))) return;
  const headers = table[0].filter(header => header && header !== legacyReviewHeader);
  if (headers.length !== weekHeaders.length || !weekHeaders.every((header, index) => headers[index] === header)) invalid();
  const positions = weekHeaders.map(header => table[0].indexOf(header));
  const legacyIndex = table[0].indexOf(legacyReviewHeader);
  const byName = new Map(rows.map(row => [row.name, row]));
  const dates = period.split(/\s*～\s*/);
  if (dates.length !== 2) invalid();
  const [periodStart, periodEnd] = dates.map(reportDate);
  for (const cells of table.slice(1)) {
    if (!cells.some(cell => cell != null && cell !== '')) continue;
    const [name, number, startValue, endValue, scheduled, actual, premium, difference, status] = positions.map(index => cells[index]);
    const employee = byName.get(name);
    if (!employee || !/^[1-9]\d*$/.test(String(number)) || typeof status !== 'string' || !status.trim()) invalid();
    const start = reportDate(startValue);
    const end = reportDate(endValue);
    if (start > end || start < periodStart || end > periodEnd) invalid();
    const worked = displayMetric(actual);
    const extra = displayMetric(premium);
    const week = {
      week: Number(number), start, end, scheduled: displayMetric(scheduled), actual: worked,
      premium: extra, totalSeconds: combinedSeconds(worked, extra), difference: displayMetric(difference),
      status: status.trim(), hoursUnderReview: hoursUnderReview(status.trim(), cells, legacyIndex),
    };
    week.gap = scheduleGap(week, true);
    employee.weeks.push(week);
  }
  for (const employee of rows) {
    const weeks = employee.weeks;
    weeks.sort((a, b) => a.week - b.week);
    weeks.forEach((row, index) => {
      if (row.week !== index + 1 || (index > 0 && row.start <= weeks[index - 1].end)) invalid();
    });
    if (!coversMonth(weeks, periodStart, periodEnd)) continue;
    if (!hasPreciseSource) employee.totalSeconds = monthlySecondsFromWeeks(employee);
    if (employee.gap && weeks.every(week => week.gap !== null)) {
      const scheduled = weeks.reduce((sum, week) => sum + week.scheduled, 0);
      const actual = weeks.reduce((sum, week) => sum + week.actual, 0);
      if (matchesDisplayed(scheduled, employee.scheduled) && matchesDisplayed(actual, employee.actual)) {
        const pending = employee.hoursUnderReview || weeks.some(week => week.hoursUnderReview);
        employee.gap = scheduleGap({...employee, scheduled, actual}, true, pending);
      }
    }
  }
}

function leaveMinutes(value, signed = false) {
  if (value === '待填約定工時' || value === '待核對月結') return value;
  const text = String(value ?? '').trim();
  if (!/^-?\d+$/.test(text)) return '待核對';
  const minutes = Number(text);
  return Number.isSafeInteger(minutes) && (signed || minutes >= 0) ? minutes : '待核對';
}

function leaveDate(value) {
  if (!value) return '';
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(value)) return '待核對';
  return reportDate(value);
}

function attachLeave(rows, table) {
  if (!table.some(row => row.some(cell => cell != null && cell !== ''))) return;
  if (!leaveHeaders.every((header, i) => table[0]?.[i] === header)) invalid();
  const people = new Map(rows.map(row => [row.name, row]));
  for (const cells of table.slice(1)) {
    if (!cells.some(cell => cell != null && cell !== '')) continue;
    const [name, asOf, start, entitlement, used, remaining, expires] = cells;
    const person = people.get(name);
    if (!person || person.leave) invalid();
    person.leave = {
      asOf: leaveDate(asOf), start: leaveDate(start), expires: leaveDate(expires),
      entitlement: leaveMinutes(entitlement), used: leaveMinutes(used), remaining: leaveMinutes(remaining, true),
    };
  }
}

function attachAttendance(rows, table) {
  if (!table.some(cells => cells.some(value => value != null && value !== ''))) return;
  if (!attendanceHeaders.every((label, i) => table[0]?.[i] === label)) return;
  const people = new Map(rows.map(row => [row.name, row]));
  const seen = new Set();
  for (const [name, ...cells] of table.slice(1)) {
    if (name == null || name === '') {
      if (cells.some(value => value != null && value !== '')) invalid();
      continue;
    }
    const person = people.get(name);
    if (!person || seen.has(name)) invalid();
    seen.add(name);
    if (cells.length !== 4 || cells.some(value => !/^\d+(?:\.\d+)?$/.test(String(value)))) continue;
    const [target,worked,annual,other] = cells.map(Number);
    if (target > 31 || !Number.isInteger(worked) || worked + annual + other > 31 + 1e-8) continue;
    person.attendance = {target,worked,annual,other};
  }
}

function registerNumber(value, { signed = false } = {}) {
  if (value == null || value === '') return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(String(value))) invalid();
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER || (!signed && number < 0)) invalid();
  return number;
}

function registerStatus(value) {
  if (typeof value !== 'string') invalid();
  if (value === '待核對：假別細分') return value;
  if (/^待核對[：:].{1,100}$/u.test(value)) return '待核對';
  if (['已核對', '僅登錄', '待核對', '待核對月結', '待填約定工時', '未滿半年',
    '進行中', '留停中', '期間已屆', '已復職'].includes(value)) return value;
  return invalid();
}

// Stage the complete sheet before attaching any rows. A foreign subject invalidates the whole supplement.
function attachRegister(report, values) {
  if (!Array.isArray(values) || !values.every(Array.isArray)) invalid();
  if (!values.length) return 'missing';
  if (values[0].length !== registerHeaders.length || !registerHeaders.every((header, i) => values[0][i] === header)) invalid();
  const groups = new Map(report.rows.map(row => [row.name, {annual: null, records: [], cases: new Set()}]));
  let count = 0;
  for (const cells of values.slice(1)) {
    if (cells.every(value => value == null || value === '')) continue;
    const [name, kind, category, rawId, start, end, used, entitlement, remaining, minutes, rawStatus, asOf] = cells;
    const group = groups.get(name);
    if (!group || cells.length < 11 || cells.length > registerHeaders.length || !['特休','案件','登錄','留停'].includes(kind)) invalid();
    if (!reportCategories.has(category)) invalid();
    const id = rawId ?? '';
    if (typeof id !== 'string' || !/^[\p{L}\p{N}_.-]{0,80}$/u.test(id)) invalid();
    const status = registerStatus(rawStatus);
    const pendingCutoff = kind === '特休' && rawStatus === '待核對：結算日期或姓名' && !asOf;
    const item = {kind, category, id, start: start ? reportDate(start) : '', end: end ? reportDate(end) : '',
      used: registerNumber(used), entitlement: registerNumber(entitlement), remaining: registerNumber(remaining, {signed:true}),
      minutes: registerNumber(minutes), status, asOf: pendingCutoff ? '' : reportDate(asOf)};
    if (pendingCutoff && (item.start || item.end || [item.used,item.entitlement,item.remaining].some(n => n !== null))) invalid();
    if (item.start && item.end && item.start > item.end) invalid();
    if (kind === '特休') {
      if (group.annual || !['特休','特別休假'].includes(category) || id || item.minutes !== null) invalid();
      group.annual = item;
    } else {
      if (kind === '案件') {
        if (item.minutes !== null || (id && group.cases.has(id))) invalid();
        if (id) group.cases.add(id);
        if (item.status === '已核對') {
          if (!id) invalid();
        } else if (item.used !== null || item.remaining !== null) invalid();
      } else if ([item.used, item.entitlement, item.remaining].some(n => n !== null)) invalid();
      if (kind === '留停' && (category !== '育嬰留職停薪' || item.minutes !== null)) invalid();
      group.records.push(item);
    }
    count++;
  }
  if (!count) return 'missing';
  if ([...groups.values()].some(group => !group.annual)) invalid();
  for (const row of report.rows) {
    const {annual, records} = groups.get(row.name);
    row.leaveRegister = {annual, records: records.sort((a,b) => b.start.localeCompare(a.start))};
  }
  return 'ready';
}

export function attachMonthlyHistory(report, values) {
  const headers=['姓名','月份','資料種類','假別','月結天數','日期','登錄分鐘','核對狀態'];
  if (!Array.isArray(values) || !values.every(Array.isArray)) invalid();
  if (!values.length) return 'missing';
  if (values[0].length!==headers.length || !headers.every((h,i)=>values[0][i]===h)) invalid();
  const grouped=new Map(report.rows.map(r=>[r.name,new Map()]));
  for (const cells of values.slice(1)) {
    if (!cells.some(v=>v!=null && v!=='')) continue;
    const [name,month,kind,category,days,when,minutes,status]=cells;
    const months=grouped.get(name);
    if (!months || !/^\d{4}\/(?:0[1-9]|1[0-2])$/.test(month) || cells.length>8) invalid();
    if (!months.has(month)) months.set(month,{month,days:{},entries:[]});
    const record=months.get(month);
    if (kind==='月結') {
      if (!monthlyCategories.includes(category) || Object.hasOwn(record.days,category) || when || minutes || status) invalid();
      record.days[category]=registerNumber(days);
    } else if (kind==='約定工時') {
      if (category!=='特休' || days || Object.hasOwn(record,'contractMinutes')) invalid();
      const start = when ? reportDate(when) : '';
      const amount = registerNumber(minutes);
      if (status==='已核對') {
        if (!start || start.slice(0,7)>month || !(amount>0 && amount<=1440)) invalid();
      } else if (status!=='待填約定工時' || amount!==null) invalid();
      record.contractMinutes = amount;
    } else if (kind==='登錄') {
      const confirmedOther = category === '其他假期' && status === '已登錄（可抵扣）';
      if ((!monthlyCategories.includes(category) && category!=='假別待核') || days ||
          (!confirmedOther && !['已登錄','待核對'].includes(status)) || !when || reportDate(when).slice(0,7)!==month) invalid();
      const mins=registerNumber(minutes);
      if ((mins===null && status!=='待核對') || mins>1440) invalid();
      record.entries.push({category,date:when,minutes:mins,status:confirmedOther ? '已登錄' : status,
        confirmedOther});
    } else invalid();
  }
  for (const months of grouped.values()) for (const r of months.values()) {
    if (!monthlyCategories.every(c=>Object.hasOwn(r.days,c))) invalid();
    r.entries.sort((a,b)=>a.date.localeCompare(b.date));
  }
  for (const row of report.rows) row.monthlyHistory=[...grouped.get(row.name).values()].sort((a,b)=>b.month.localeCompare(a.month));
  return 'ready';
}

function parseReport(values, role, title) {
  if (!Array.isArray(values) || !values.every(Array.isArray)) invalid();
  const weekTable = values.map(row => row.slice(11, 21));
  const leaveTable = values.map(row => row.slice(22, 29));
  const attendanceTable = values.map(row => row.slice(29, 34));
  // Sheets pads the monthly columns with empty strings when the weekly table is wider or taller.
  values = values.map(row => {
    const monthly = row.slice(0, 11);
    while (monthly.length && (monthly.at(-1) == null || monthly.at(-1) === '')) monthly.pop();
    return monthly;
  });
  if (values[0]?.[0] !== title || values[1]?.[0] !== '核對期間' ||
      values[2]?.[0] !== '資料更新（台灣時間）' || !values[1][1] || !values[2][1]) invalid();
  const entries = values.slice(5).filter(row => row.some(cell => cell != null && cell !== ''));
  const headers = role === 'admin' ? values[4] : entries.map(row => row[0]);
  if (!Array.isArray(headers) || new Set(headers).size !== headers.length ||
      !Object.values(columns).every(name => headers.includes(name))) invalid();
  if (role === 'employee' && (values[4]?.[0] !== '項目' || values[4]?.[1] !== '目前累計' ||
      entries.some(row => row.length > 2))) invalid();
  const fieldRows = role === 'admin' ? entries : [entries.map(row => row[1])];
  const preciseIndex = headers.indexOf(preciseTotalHeader);
  const legacyIndex = headers.indexOf(legacyReviewHeader);
  const rowNames = new Set();
  const rows = fieldRows.map(values => {
    const row = {};
    for (const [key, header] of Object.entries(columns)) {
      const value = values[headers.indexOf(header)];
      row[key] = ['name','type','status'].includes(key) ? String(value ?? '').trim() : displayMetric(value);
    }
    if (!row.name || !row.type || !row.status || rowNames.has(row.name)) invalid();
    if (role === 'employee' && prefix + row.name !== title) invalid();
    rowNames.add(row.name);
    row.hoursUnderReview = hoursUnderReview(row.status, values, legacyIndex);
    const total = displayMetric(values[headers.indexOf('含加成 h')]);
    row.totalHours = [row.actual, row.premium, total].every(isDuration) ? total : null;
    row.totalSeconds = sourceSeconds(values[preciseIndex], row.totalHours);
    row.gap = scheduleGap(row, false);
    row.weeks = [];
    row.leave = null;
    row.attendance = null;
    return row;
  });
  if (!rows.length) invalid();
  const period = String(values[1][1]);
  attachWeeks(rows, weekTable, period, preciseIndex !== -1);
  attachLeave(rows, leaveTable);
  attachAttendance(rows, attendanceTable);
  return {role, period, asOf: String(values[2][1]), rows};
}

const dailyHeaders = ['姓名','日期','出勤項目','早診上班','早診下班','午診上班','午診下班','晚診上班','晚診下班','總時數','加成給付時數','假別時數'];

function dailyClock(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?:\(西醫\))?$/.exec(value);
  return match ? Number(match[1])*3600 + Number(match[2])*60 + Number(match[3] || 0) : NaN;
}

function dailySeconds(value) {
  if (value == null || value === '') return 0;
  const text = String(value).trim();
  const parts = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(text) ||
    /^(?:(\d{1,2}(?:\.\d+)?)\s*(?:小時|時))?\s*(?:(\d+)\s*分(?:鐘)?)?\s*(?:(\d+)\s*秒)?$/.exec(text);
  if (!parts || !parts.slice(1).some(Boolean)) return NaN;
  if ((parts[1] && Number(parts[2]) >= 60) || ((parts[1] || parts[2]) && Number(parts[3]) >= 60)) return NaN;
  const seconds = Number(parts[1]||0)*3600 + Number(parts[2]||0)*60 + Number(parts[3]||0);
  return Number.isSafeInteger(seconds) && seconds <= 86400 ? seconds : NaN;
}

function checkDay(day) {
  let lastEnd = -1, total = 0;
  for (const [start, end] of day.shifts) {
    if (!start && !end) continue;
    if (!start || !end) return '上下班打卡不完整';
    const from = dailyClock(start), to = dailyClock(end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return '上下班時間異常';
    if (from < lastEnd) return '診次時間重疊';
    lastEnd = to;
    total += to - from;
  }
  if (dailySeconds(day.hours) !== total) return '總時數與打卡不符';
  if (!Number.isFinite(dailySeconds(day.premium))) return '加成時數異常';
  if (day.leave) {
    const spans = String(day.leave).split(/\s*[,，、；;＋+\n]\s*/);
    const seconds = spans.reduce((sum, v) => sum + (v ? dailySeconds(v) : NaN), 0);
    if (!Number.isFinite(seconds) || seconds > 86400) return '假別時數異常';
  }
  return '';
}

function checkDailyTotals(row, days) {
  const worked = days.reduce((s, d) => s + dailySeconds(d.hours), 0);
  const premium = days.reduce((s, d) => s + dailySeconds(d.premium), 0);
  if (isDuration(row.actual) && !matchesDisplayed(worked / 3600, row.actual)) return '逐日打卡加總與月報不符';
  if (isDuration(row.premium) && !matchesDisplayed(premium / 3600, row.premium)) return '逐日加成加總與月報不符';
  if (row.totalSeconds != null && row.totalSeconds !== worked + premium) return '逐日含加成總時數與月報不符';
  return '';
}

function attachDailyAttendance(report, values) {
  if (!values?.length) return 'missing';
  if (!Array.isArray(values) || !values.every(Array.isArray)) invalid();
  const [meta, headers, ...entries] = values;
  if (meta?.[0] !== '核對期間' || meta?.[2] !== '對應報表更新') invalid();
  if (meta[1] !== report.period || meta[3] !== report.asOf) return 'stale';
  if (headers?.length !== dailyHeaders.length || headers.some((v,i) => v !== dailyHeaders[i])) invalid();
  const [start,end] = report.period.split(/\s*～\s*/).map(reportDate);
  const dayCount = (Date.parse(end.replaceAll('/', '-') + 'T00:00:00Z') - Date.parse(start.replaceAll('/', '-') + 'T00:00:00Z')) / 86400000 + 1;
  const people = new Map(report.rows.map(row => [row.name, new Map()]));
  for (const cells of entries) {
    if (!cells.some(Boolean)) continue;
    const days = people.get(cells[0]);
    const date = reportDate(cells[1]);
    if (!days || days.has(date) || date < start || date > end || cells.length > dailyHeaders.length) invalid();
    const [, , kind = '', amIn = '', amOut = '', pmIn = '', pmOut = '', nightIn = '', nightOut = '', hours = '', premium = '', leave = ''] = cells;
    days.set(date, {date, kind, shifts:[[amIn,amOut],[pmIn,pmOut],[nightIn,nightOut]], hours, premium, leave});
  }
  let status = 'ready';
  for (const row of report.rows) {
    const days = people.get(row.name);
    if (days.size !== dayCount) {
      if (status === 'ready') status = 'incomplete';
      continue;
    }
    row.dailyAttendance = [...days.values()].sort((a,b) => a.date.localeCompare(b.date));
    for (const day of row.dailyAttendance) {
      const issue = checkDay(day);
      if (issue) day.review = issue;
    }
    const problems = row.dailyAttendance.filter(day => day.review);
    const mismatch = problems.length ? '' : checkDailyTotals(row, row.dailyAttendance);
    if (!problems.length && !mismatch) continue;
    if (mismatch) row.dailyNotice = mismatch;
    row.hoursUnderReview = true;
    row.gap = null;
    row.difference = null;
    for (const week of row.weeks) {
      if (mismatch || problems.some(d => d.date >= week.start && d.date <= week.end)) {
        week.gap = null;
        week.hoursUnderReview = true;
        week.difference = null;
      }
    }
    status = 'review';
  }
  return status;
}

export async function loadReport(accessToken, config, {signal} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new HoursReportError('auth');
  const issuer = config?.issuerFingerprint?.toLowerCase();
  const admin = config?.adminFileFingerprint?.toLowerCase();
  const reader = config?.adminReaderFingerprint?.toLowerCase();
  if (![issuer, admin].every(value => /^[a-f0-9]{64}$/.test(value ?? ''))) throw new HoursReportError('config');
  const {role, file} = await findReport(accessToken, issuer, admin, reader, signal);
  const range = encodeURIComponent("'工時核對'!A1:AH");
  const url = new URL('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(file.id) + '/values/' + range);
  url.searchParams.set('valueRenderOption', 'FORMATTED_VALUE');
  const result = await readGoogle(url, accessToken, signal);
  const report = parseReport(result.values, role, file.name);
  const registerRange = "'假別明細'!A1:L";
  const registerUrl = new URL(url);
  registerUrl.pathname = '/v4/spreadsheets/' + encodeURIComponent(file.id) + '/values/' + encodeURIComponent(registerRange);
  try {
    const supplement = await readGoogle(registerUrl, accessToken, signal, registerRange);
    report.leaveRegisterStatus = attachRegister(report, supplement?.values ?? []);
  } catch (error) {
    if (!(error instanceof HoursReportError) || !['format','service'].includes(error.code)) throw error;
    report.leaveRegisterStatus = error.code === 'format' ? 'invalid' : 'unavailable';
  }
  const historyRange="'每月紀錄'!A1:H";
  const historyUrl=new URL(url);
  historyUrl.pathname='/v4/spreadsheets/'+encodeURIComponent(file.id)+'/values/'+encodeURIComponent(historyRange);
  try {
    const response=await readGoogle(historyUrl,accessToken,signal,historyRange);
    report.historyStatus=attachMonthlyHistory(report,response?.values??[]);
  } catch(error) {
    if (!(error instanceof HoursReportError) || !['format','service'].includes(error.code)) throw error;
    report.historyStatus=error.code==='format'?'invalid':'unavailable';
  }
  const dailyRange = "'每日出勤明細'!A1:L";
  const dailyUrl = new URL(url);
  dailyUrl.pathname = '/v4/spreadsheets/' + encodeURIComponent(file.id) + '/values/' + encodeURIComponent(dailyRange);
  try {
    const response = await readGoogle(dailyUrl, accessToken, signal, dailyRange);
    report.dailyStatus = attachDailyAttendance(report, response?.values);
  } catch (error) {
    if (!(error instanceof HoursReportError) || !['format','service'].includes(error.code)) throw error;
    report.dailyStatus = error.code === 'format' ? 'invalid' : 'unavailable';
  }
  return report;
}

