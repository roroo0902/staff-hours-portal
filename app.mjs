import { showProfile, hideProfile, PROFILE_SCOPE } from './employee-profile.mjs?v=readonly-login-1';
import { config } from './portal-config.mjs?v=manager-reader-2&schedule=1';
import { browserContext, copyPortalHome, portalHome } from './login-browser.mjs';
import { renderDashboard } from './hours-dashboard.mjs?v=attendance-units-1';
import { createScheduleDrive } from './schedule-drive.mjs?v=review-fixes-1';
import { HoursReportError, loadReport, REPORT_SCOPES } from './portal-data.mjs?v=hourly-agreement-1';

const notice = document.getElementById('notice');
const report = document.getElementById('report');
const login = document.getElementById('login');
const photoOption = document.getElementById('photo-option');
const enablePhoto = document.getElementById('enable-photo');
const refresh = document.getElementById('refresh');
const logout = document.getElementById('logout');
const help = document.getElementById('login-help');
const browser = browserContext(navigator);
const embeddedNotice = '請在 Safari 或 Chrome 開啟查詢頁，再使用 Google 帳號登入。';
help.hidden = !browser.mobile;

function openLoginHelp() {
  help.hidden = false;
  help.open = true;
}

document.getElementById('copy-portal').addEventListener('click', async () => {
  document.getElementById('copy-status').textContent = await copyPortalHome(navigator, document.getElementById('portal-url'));
});

let accessToken = '';
let profileGranted = false;
let expiresAt = 0;
let generation = 0;
let deadlineTimer;
let expiryTimer;
let request;
let dashboard;
let snapshot;
let refreshTimer;
let backgroundRequest;
const refreshPeriod = 60000;
const readyMessage = '已讀取工時與假別。使用共用裝置時，查詢完請登出。';

function stopBackgroundReads() {
  clearTimeout(refreshTimer);
  backgroundRequest?.abort();
  backgroundRequest = null;
}

function scheduleRead() {
  clearTimeout(refreshTimer);
  if (!document.hidden && dashboard) refreshTimer = setTimeout(refreshInBackground, refreshPeriod);
}

async function refreshInBackground() {
  if (document.hidden || !dashboard || backgroundRequest) return;
  if (expired()) return signOut('登入已到期，請重新登入。');
  clearTimeout(refreshTimer);
  const current = backgroundRequest = new AbortController();
  const deadline = setTimeout(() => current.abort(), 45000);
  refresh.disabled = true;
  try {
    const data = await loadReport(accessToken, config, {signal:current.signal});
    if (backgroundRequest !== current) return;
    if (expired()) return signOut('登入已到期，請重新登入。');
    const next = JSON.stringify(data);
    if (snapshot !== next) {
      if (!dashboard.update(data)) return signOut('查詢身分已變更，請重新登入。');
      snapshot = next;
    }
    if (notice.textContent !== readyMessage) notice.textContent = readyMessage;
  } catch (error) {
    if (backgroundRequest !== current) return;
    if (error instanceof HoursReportError && error.code !== 'service') return signOut(error.message);
    notice.textContent = '自動更新暫時無法完成，畫面顯示上次讀取的資料。稍後會再試。';
  } finally {
    clearTimeout(deadline);
    if (backgroundRequest === current) {
      backgroundRequest = null;
      refresh.disabled = false;
      scheduleRead();
    }
  }
}

function clearReport() {
  stopBackgroundReads();
  dashboard = null;
  snapshot = null;
  hideProfile();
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
  profileGranted = false;
  enablePhoto.checked = false;
  photoOption.hidden = login.hidden;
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
  notice.textContent = '正在讀取這個帳號可查閱的工時與假別。';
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
    const isActive = () => {
      if (attempt !== generation || report.hidden) return false;
      if (!expired()) return true;
      signOut('登入已到期，請重新登入。');
      return false;
    };
    const schedule = data.role === 'admin'
      ? createScheduleDrive({clientId:config.clientId, folderFingerprint:config.scheduleFolderFingerprint,
        portalToken:accessToken, isActive, signal:request.signal}) : null;
    dashboard = renderDashboard(report, data, isActive, schedule);
    snapshot = JSON.stringify(data);
    report.hidden = false;
    document.body.classList.add('has-report');
    const profileName = data.role === 'admin' ? '管理者' : data.rows[0].name;
    void showProfile(profileName, accessToken, profileGranted, request.signal);
    clearTimeout(deadlineTimer);
    refresh.disabled = false;
    notice.textContent = readyMessage;
    scheduleRead();
  } catch (error) {
    if (attempt === generation) signOut(error instanceof HoursReportError ? error.message : '無法讀取查詢表。請稍後再試。');
  }
}

function startLogin() {
  if (browser.embedded) {
    notice.textContent = embeddedNotice;
    openLoginHelp();
    return;
  }
  // 大頭照授權只適用於這一次登入，切換帳號或重試都先回到唯讀。
  const requestProfile = !photoOption.hidden && enablePhoto.checked;
  signOut('請選擇診所登記的 Google 帳號，並允許讀取查詢表。');
  const attempt = generation;
  photoOption.hidden = true;
  login.textContent = '重新選擇 Google 帳號';
  logout.textContent = '取消登入';
  logout.hidden = false;
  const failed = error => {
    if (generation !== attempt) return;
    if (error?.type === 'popup_failed_to_open') {
      signOut('無法開啟登入視窗。請允許這個網站開啟彈出式視窗，再按登入。');
      if (browser.mobile) openLoginHelp();
      return;
    }
    if (requestProfile) {
      signOut('登入未完成。直接按登入即可查詢工時與假別，無須啟用大頭照。');
    } else {
      signOut('登入未完成，請重新選擇 Google 帳號。');
    }
  };
  try {
    // 每次按下登入都建立獨立 callback，讓先前視窗晚回來的結果失效。
    const oauth = window.google.accounts.oauth2;
    const client = oauth.initTokenClient({
      client_id: config.clientId,
      scope: requestProfile ? REPORT_SCOPES + ' ' + PROFILE_SCOPE : REPORT_SCOPES,
      include_granted_scopes: false,
      prompt: 'select_account',
      error_callback: failed,
      callback(response) {
        if (attempt !== generation) return;
        const seconds = Number(response.expires_in);
        if (response.error || !response.access_token || !Number.isFinite(seconds) || seconds <= 0) {
          failed(response);
          return;
        }
        if (!oauth.hasGrantedAllScopes(response, ...REPORT_SCOPES.split(' '))) {
          signOut('請重新登入並允許讀取雲端硬碟檔案資訊和試算表，才能查詢工時與假別。');
          return;
        }
        profileGranted = requestProfile && oauth.hasGrantedAllScopes(response, PROFILE_SCOPE);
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
window.addEventListener('pagehide', () => {
  if (!browser.embedded) signOut('請重新登入查詢工時。');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(refreshTimer);
  else if (accessToken && expired()) signOut('登入已到期，請重新登入。');
  else void refreshInBackground();
});

if (!config?.clientId || !config?.issuerFingerprint || !config?.adminFileFingerprint) {
  notice.textContent = '同頁登入尚待 Google 授權設定。你可以先從 Google 雲端硬碟查看工時。';
} else if (browser.embedded) {
  if (/\bLine\//i.test(navigator.userAgent)) {
    notice.textContent = '請開啟手機瀏覽器，再使用診所登記的 Google 帳號查詢工時。';
    const external = document.createElement('a');
    const url = new URL(portalHome);
    url.searchParams.set('openExternalBrowser', '1');
    external.href = url.href;
    external.textContent = '開啟手機瀏覽器查詢工時';
    login.before(external);
    help.querySelector('summary').textContent = '點選後仍停在 LINE？';
  } else {
    notice.textContent = embeddedNotice;
    openLoginHelp();
  }
} else {
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  const scriptTimeout = setTimeout(showLoadError, 15000);
  function showLoadError() {
    notice.textContent = 'Google 登入元件未能載入。請確認網路連線後重新整理頁面。';
    if (browser.mobile) openLoginHelp();
  }
  script.onload = () => {
    clearTimeout(scriptTimeout);
    if (!window.google?.accounts?.oauth2) {
      showLoadError();
      return;
    }
    notice.textContent = '登入後可查看截至週末的月累計工時與假別紀錄。查詢只需允許讀取 Google 雲端硬碟檔案資訊與試算表。';
    enablePhoto.checked = false;
    photoOption.hidden = false;
    login.hidden = false;
  };
  script.onerror = () => {
    clearTimeout(scriptTimeout);
    showLoadError();
  };
  document.head.append(script);
}
