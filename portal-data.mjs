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
  pendingDays: '待核天數',
  status: '核對狀態',
};
const weekHeaders = ['員工', '週次', '起日', '迄日', '應上班 h', '實際打卡 h', '加班加成 h', '差額 h', '待核天數', '核對狀態'];
const leaveHeaders = ['姓名', '特休結算日', '本期特休起日', '本期特休額度（分鐘）', '本期已休（分鐘）', '剩餘特休（分鐘）', '特休到期日'];
const preciseTotalHeader = '打卡＋加成合計（時:分:秒）';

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

async function readGoogle(url, accessToken, signal) {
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

function scheduleGap(row, exact, pending = awaitingReview(row)) {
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

function awaitingReview(row) {
  return row.pendingDays !== 0 || /待|缺|暫|未/.test(row.status);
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
  if (!weekHeaders.every((header, index) => table[0][index] === header)) invalid();
  const byName = new Map(rows.map(row => [row.name, row]));
  const dates = period.split(/\s*～\s*/);
  if (dates.length !== 2) invalid();
  const [periodStart, periodEnd] = dates.map(reportDate);
  for (const cells of table.slice(1)) {
    if (!cells.some(cell => cell != null && cell !== '')) continue;
    const [name, number, startValue, endValue, scheduled, actual, premium, difference, pendingDays, status] = cells;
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
      pendingDays: displayMetric(pendingDays), status: status.trim(),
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
        const pending = awaitingReview(employee) || weeks.some(awaitingReview);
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

function parseReport(values, role, title) {
  if (!Array.isArray(values) || !values.every(Array.isArray)) invalid();
  const weekTable = values.map(row => row.slice(11, 21));
  const leaveTable = values.map(row => row.slice(22, 29));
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
    const total = displayMetric(values[headers.indexOf('含加成 h')]);
    row.totalHours = [row.actual, row.premium, total].every(isDuration) ? total : null;
    row.totalSeconds = sourceSeconds(values[preciseIndex], row.totalHours);
    row.gap = scheduleGap(row, false);
    row.weeks = [];
    row.leave = null;
    return row;
  });
  if (!rows.length) invalid();
  const period = String(values[1][1]);
  attachWeeks(rows, weekTable, period, preciseIndex !== -1);
  attachLeave(rows, leaveTable);
  return {role, period, asOf: String(values[2][1]), rows};
}

export async function loadReport(accessToken, config, {signal} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new HoursReportError('auth');
  const issuer = config?.issuerFingerprint?.toLowerCase();
  const admin = config?.adminFileFingerprint?.toLowerCase();
  const reader = config?.adminReaderFingerprint?.toLowerCase();
  if (![issuer, admin].every(value => /^[a-f0-9]{64}$/.test(value ?? ''))) throw new HoursReportError('config');
  const {role, file} = await findReport(accessToken, issuer, admin, reader, signal);
  const range = encodeURIComponent("'工時核對'!A1:AC");
  const url = new URL('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(file.id) + '/values/' + range);
  url.searchParams.set('valueRenderOption', 'FORMATTED_VALUE');
  const result = await readGoogle(url, accessToken, signal);
  return parseReport(result.values, role, file.name);
}

