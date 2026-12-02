import { config } from './portal-config.mjs';
import { HoursReportError, loadReport, REPORT_SCOPES } from './portal-data.mjs';

const notice = document.getElementById('notice');
const report = document.getElementById('report');
const login = document.getElementById('login');
const refresh = document.getElementById('refresh');
const logout = document.getElementById('logout');

const fields = [
  ['scheduled', '應上班時數'],
  ['actual', '實際打卡工時'],
  ['premium', '加班加成時數'],
  ['total', '打卡＋加成合計'],
  ['difference', '差額（實際－應上）'],
];
let accessToken = '';
let expiresAt = 0;
let generation = 0;
let deadlineTimer;
let expiryTimer;
let request;

function clearReport() {
  report.hidden = true;
  report.replaceChildren();
}

function signOut(message) {
  generation += 1;
  clearTimeout(deadlineTimer);
  clearTimeout(expiryTimer);
  request?.abort();
  request = null;
  accessToken = '';
  expiresAt = 0;
  clearReport();
  refresh.hidden = true;
  refresh.disabled = false;
  logout.hidden = true;
  logout.textContent = '登出';
  login.disabled = false;
  login.textContent = '使用 Google 帳號登入';
  login.classList.remove('switch');
  notice.textContent = message;
}

function expired() {
  return !accessToken || Date.now() >= expiresAt;
}

function text(value) {
  return value == null || value === '' ? '—' : String(value);
}

function hours(value) {
  if (!Number.isFinite(value)) return text(value);
  if (value !== 0 && Math.abs(value) < 0.005) return '少於 0.01 小時';
  return value.toLocaleString('zh-TW', { maximumFractionDigits: 2 }) + ' 小時';
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function clockDuration(seconds) {
  if (seconds === 0) return '0 小時';
  const wholeHours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const parts = [];
  if (wholeHours) parts.push(wholeHours + ' 小時');
  if (wholeHours || minutes) parts.push(minutes + ' 分');
  parts.push(seconds % 60 + ' 秒');
  return parts.join(' ');
}

function recordedTotal(row) {
  if (!Number.isFinite(row.actual) || !Number.isFinite(row.premium)) return '待核';
  let value;
  if (Number.isSafeInteger(row.totalSeconds) && row.totalSeconds >= 0) {
    value = clockDuration(row.totalSeconds);
  } else if (Number.isFinite(row.totalHours) && row.totalHours >= 0) {
    value = row.totalHours > 0 && row.totalHours < 0.005 ? '少於 0.01 小時（約數）' : '約 ' + hours(row.totalHours);
  } else {
    return '待核';
  }
  const scheduleOnly = row.status === '待核對：缺班表' && row.pendingDays === 0;
  const pending = row.pendingDays > 0 || (!scheduleOnly && /待|缺|暫|未/.test(row.status));
  return pending ? '暫計 ' + value : value;
}

function metric(row, field) {
  if (field === 'total') return recordedTotal(row);
  if (field !== 'difference') return hours(row[field]);
  const amount = row.difference;
  if (!Number.isFinite(amount)) return '待核';
  const pending = row.pendingDays !== 0 || /待|缺|暫|未/.test(row.status);
  if (amount === 0) return pending ? '暫算 0 小時' : '相符（0 小時）';
  const direction = amount > 0 ? '多' : '少';
  const quantity = hours(Math.abs(amount));
  const difference = Math.abs(amount) < 0.005 ? '較' + direction + '（' + quantity + '）' : direction + ' ' + quantity;
  return (pending ? '暫算' : '') + difference;
}

function renderPeriod(rows, employee) {
  if (employee) {
    const row = rows[0];
    const content = document.createDocumentFragment();
    const values = element('dl', undefined, 'metrics');
    for (const [field, label] of fields) {
      const card = element('div');
      card.append(element('dt', label), element('dd', metric(row, field)));
      values.append(card);
    }
    content.append(values, element('p', '核對狀態　' + text(row.status)),
      element('p', '待核天數　' + text(row.pendingDays), 'note'));
    return content;
  }
  const wrap = element('div', undefined, 'table-wrap');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', '全員工時表');
  const table = element('table');
  const tr = table.createTHead().insertRow();
  const labels = ['姓名', '類型', ...fields.map(pair => pair[1]), '待核天數', '核對狀態'];
  for (const label of labels) {
    const th = element('th', label);
    th.scope = 'col';
    tr.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    const name = element('th', text(row.name));
    name.scope = 'row';
    line.append(name);
    const values = [text(row.type), ...fields.map(([field]) => metric(row, field)), text(row.pendingDays), text(row.status)];
    values.forEach((value, index) => {
      const cell = element('td', value);
      cell.dataset.label = labels[index + 1];
      line.append(cell);
    });
  }
  wrap.append(table);
  return wrap;
}

function render(data) {
  if (!data || !Array.isArray(data.rows) ||
      !['employee', 'admin'].includes(data.role) ||
      (data.role === 'employee' && data.rows.length !== 1)) {
    throw new Error('REPORT_FORMAT');
  }
  const employee = data.role === 'employee';
  const title = employee ? text(data.rows[0].name) + '的工時' : '全員工時';
  const weeks = new Map();
  for (const row of data.rows) {
    for (const week of row.weeks ?? []) {
      const previous = weeks.get(week.week);
      if (previous && (previous.start !== week.start || previous.end !== week.end)) throw new Error('REPORT_FORMAT');
      weeks.set(week.week, { start: week.start, end: week.end });
    }
  }
  const label = element('label', '查看期間', 'period-control');
  const select = element('select');
  const monthOption = element('option', '月累計');
  monthOption.value = '';
  select.append(monthOption);
  for (const [number, dates] of [...weeks].sort(([a], [b]) => a - b)) {
    const option = element('option', '第 ' + number + ' 週（' + dates.start + '～' + dates.end + '）');
    option.value = String(number);
    select.append(option);
  }
  label.append(select);
  const description = element('p', undefined, 'selection-note');
  description.setAttribute('aria-live', 'polite');
  const details = element('div');
  function showSelection() {
    const number = Number(select.value);
    const dates = weeks.get(number);
    description.textContent = dates
      ? '第 ' + number + ' 週僅計 ' + dates.start + '～' + dates.end + ' 當週工時。差額為實際打卡減應上班時數。'
      : '月累計包含核對期間內的工時。差額為實際打卡減應上班時數。' + (weeks.size ? '' : ' 目前尚無每週明細。');
    const rows = dates ? data.rows.map(row => ({
      name: row.name, type: row.type, status: '待核對：缺當週資料',
      ...row.weeks?.find(week => week.week === number),
    })) : data.rows;
    details.replaceChildren(renderPeriod(rows, employee));
  }
  const attempt = generation;
  select.addEventListener('change', () => {
    if (attempt !== generation || !report.contains(select)) return;
    if (expired()) return signOut('登入已到期，請重新登入。');
    showSelection();
  });
  showSelection();
  report.replaceChildren(element('h2', title),
    element('p', '核對期間　' + text(data.period) + '　資料更新（台灣時間）　' + text(data.asOf), 'period'),
    label, description, details);
  report.hidden = false;
}

async function readReport() {
  if (expired()) {
    signOut('登入已到期，請重新登入。');
    return;
  }
  const attempt = ++generation;
  request?.abort();
  request = new AbortController();
  clearTimeout(deadlineTimer);
  clearReport();
  refresh.disabled = true;
  notice.textContent = '正在讀取這個帳號可查閱的工時。';
  deadlineTimer = setTimeout(() => {
    if (generation === attempt) signOut('讀取逾時，請重新登入。');
  }, 45000);
  try {
    const data = await loadReport(accessToken, config, { signal: request.signal });
    if (attempt !== generation) return;
    if (expired()) {
      signOut('登入已到期，請重新登入。');
      return;
    }
    render(data);
    clearTimeout(deadlineTimer);
    refresh.disabled = false;
    notice.textContent = '已讀取工時。使用共用裝置時，查詢完請登出。';
  } catch (error) {
    if (attempt === generation) signOut(error instanceof HoursReportError ? error.message : '無法讀取查詢表。請稍後再試。');
  }
}

function startLogin() {
  signOut('請選擇診所登記的 Google 帳號，並允許讀取查詢表。');
  const attempt = generation;
  login.textContent = '重新選擇 Google 帳號';
  logout.textContent = '取消登入';
  logout.hidden = false;
  const failed = () => {
    if (generation === attempt) signOut('登入未完成，請重新選擇 Google 帳號。');
  };
  try {
    // 每次按下登入都建立獨立 callback，讓先前視窗晚回來的結果失效。
    const oauth = window.google.accounts.oauth2;
    const client = oauth.initTokenClient({
      client_id: config.clientId,
      scope: REPORT_SCOPES,
      include_granted_scopes: false,
      prompt: 'select_account',
      error_callback: failed,
      callback(response) {
        if (attempt !== generation) return;
        const seconds = Number(response.expires_in);
        if (response.error || !response.access_token || !Number.isFinite(seconds) ||
            seconds <= 0 || !oauth.hasGrantedAllScopes(response, ...REPORT_SCOPES.split(' '))) {
          failed();
          return;
        }
        accessToken = response.access_token;
        const duration = Math.min(seconds, 15 * 60) * 1000;
        expiresAt = Date.now() + duration;
        expiryTimer = setTimeout(() => signOut('登入已到期，請重新登入。'), duration);
        login.textContent = '切換帳號';
        login.classList.add('switch');
        refresh.hidden = false;
        logout.textContent = '登出';
        void readReport();
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  } catch {
    failed();
  }
}

login.addEventListener('click', startLogin);
refresh.addEventListener('click', readReport);
logout.addEventListener('click', () => signOut(accessToken ? '已登出工時查詢。' : '已取消登入。'));
window.addEventListener('pagehide', () => signOut('請重新登入查詢工時。'));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && accessToken && expired()) signOut('登入已到期，請重新登入。');
});

if (!config?.clientId || !config?.issuerFingerprint || !config?.adminFileFingerprint) {
  notice.textContent = '同頁登入尚待 Google 授權設定。你可以先從 Google 雲端硬碟查看工時。';
} else {
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  const scriptTimeout = setTimeout(showLoadError, 15000);
  function showLoadError() {
    notice.textContent = 'Google 登入元件未能載入。請重新整理頁面，或從雲端硬碟開啟查詢表。';
  }
  script.onload = () => {
    clearTimeout(scriptTimeout);
    if (!window.google?.accounts?.oauth2) {
      showLoadError();
      return;
    }
    notice.textContent = '登入後可查看截至週末的月累計工時。Google 會要求讀取雲端硬碟檔案資訊與試算表的權限，本頁只查詢診所的工時核對檔。';
    login.hidden = false;
  };
  script.onerror = () => {
    clearTimeout(scriptTimeout);
    showLoadError();
  };
  document.head.append(script);
}
