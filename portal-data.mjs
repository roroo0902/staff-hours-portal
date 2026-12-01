const prefix = '診所月累計工時查詢・';
const overview = prefix + '全員總覽';
const mime = 'application/vnd.google-apps.spreadsheet';
const columns = {
  name: '員工',
  type: '類型',
  scheduled: '應上班 h',
  actual: '實際打卡 h',
  premium: '加班加成 h',
  pendingDays: '待核天數',
  status: '核對狀態',
};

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

async function findReport(accessToken, issuer, adminFingerprint, signal) {
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.search = new URLSearchParams({
    q: `trashed = false and mimeType = '${mime}' and name contains '${prefix}'`,
    fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType,trashed,parents,owners(permissionId),ownedByMe,shortcutDetails)',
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
        if (await fingerprint(file.id) !== adminFingerprint || file.ownedByMe !== true) {
          throw new HoursReportError('forbidden');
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

function parseReport(values, role, title) {
  if (!Array.isArray(values) || values[0]?.[0] !== title || values[1]?.[0] !== '核對期間' ||
      values[2]?.[0] !== '資料更新（台灣時間）' || !values[1][1] || !values[2][1]) invalid();
  const entries = values.slice(5).filter(row => row.some(cell => cell != null && cell !== ''));
  const headers = role === 'admin' ? values[4] : entries.map(row => row[0]);
  if (!Array.isArray(headers) || new Set(headers).size !== headers.length ||
      !Object.values(columns).every(name => headers.includes(name))) invalid();
  if (role === 'employee' && (values[4]?.[0] !== '項目' || values[4]?.[1] !== '目前累計' ||
      entries.some(row => row.length > 2))) invalid();
  const fieldRows = role === 'admin' ? entries : [entries.map(row => row[1])];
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
    return row;
  });
  if (!rows.length) invalid();
  return {role, period: String(values[1][1]), asOf: String(values[2][1]), rows};
}

export async function loadReport(accessToken, config, {signal} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new HoursReportError('auth');
  const issuer = config?.issuerFingerprint?.toLowerCase();
  const admin = config?.adminFileFingerprint?.toLowerCase();
  if (![issuer, admin].every(value => /^[a-f0-9]{64}$/.test(value ?? ''))) throw new HoursReportError('config');
  const {role, file} = await findReport(accessToken, issuer, admin, signal);
  const range = encodeURIComponent("'工時核對'!A1:J");
  const url = new URL('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(file.id) + '/values/' + range);
  url.searchParams.set('valueRenderOption', 'FORMATTED_VALUE');
  const result = await readGoogle(url, accessToken, signal);
  return parseReport(result.values, role, file.name);
}

