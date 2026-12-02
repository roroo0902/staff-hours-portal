import { config } from './portal-config.mjs';
import { renderDashboard } from './hours-dashboard.mjs?v=mobile-overtime-1';
import { HoursReportError, loadReport, REPORT_SCOPES } from './portal-data.mjs?v=milestones-1';

const notice = document.getElementById('notice');
const report = document.getElementById('report');
const login = document.getElementById('login');
const refresh = document.getElementById('refresh');
const logout = document.getElementById('logout');

let accessToken = '';
let expiresAt = 0;
let generation = 0;
let deadlineTimer;
let expiryTimer;
let request;

function clearReport() {
  document.body.classList.remove('has-report');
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
    renderDashboard(report, data, () => {
      if (attempt !== generation || report.hidden) return false;
      if (!expired()) return true;
      signOut('登入已到期，請重新登入。');
      return false;
    });
    report.hidden = false;
    document.body.classList.add('has-report');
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
