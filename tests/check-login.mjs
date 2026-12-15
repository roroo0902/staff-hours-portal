import assert from 'node:assert/strict';

// Runs only in the isolated portal.example browser fixture.
export function fixtureGoogle() {
  window.requests = [];
  window.google = {accounts:{oauth2:{
    initTokenClient(options) {
      return {requestAccessToken() {
        const {scope,include_granted_scopes} = options;
        window.requests.push({scope,include_granted_scopes});
        const result = window.nextConsent;
        window.nextConsent = '';
        if (result === 'closed') return options.error_callback({type:'popup_closed'});
        if (result === 'denied') return options.callback({error:'access_denied'});
        const granted = scope.split(' ').filter(s => !result || !s.endsWith(result));
        const complete = () => options.callback({
          access_token:'fixture',expires_in:result === 'short' ? 20 : 3600,scope:granted.join(' ')
        });
        if (result === 'delayed') window.finishConsent = complete;
        else complete();
      }};
    },
    hasGrantedAllScopes(response,...scopes) {
      return scopes.every(scope => response.scope.split(' ').includes(scope));
    }
  }}};
}

export async function checkLogin({page,origin,reads}) {
  const basic = ['drive.metadata.readonly','spreadsheets.readonly'];
  const login = page.locator('#login'), logout = page.locator('#logout');
  const photo = page.getByRole('checkbox',{name:/啟用大頭照/});
  const report = page.locator('#report'), edit = page.locator('#profile-edit');
  const consent = result => page.evaluate(value => { window.nextConsent = value; },result);
  const verifyScope = async (withPhoto = false) => {
    const scopes = withPhoto ? [...basic,'drive.appdata'] : basic;
    assert.deepEqual(await page.evaluate(() => window.requests.at(-1)),{
      scope:scopes.map(s => 'https://www.googleapis.com/auth/'+s).join(' '),
      include_granted_scopes:false
    });
  };
  const verifyCleared = async () => {
    assert.equal(await report.textContent(),'');
    assert.equal(await page.locator('#profile-name').textContent(),'');
    assert.ok(await photo.isVisible());
    assert.equal(await photo.isChecked(),false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  };
  const readOnly = async () => {
    const before = reads.profile;
    await login.click();
    await verifyScope();
    await report.waitFor();
    assert.equal(await edit.isDisabled(),true);
    assert.equal(await photo.isVisible(),false);
    assert.equal(reads.profile,before);
  };
  await page.clock.install();
  await page.goto(origin);
  await readOnly();
  await logout.click();
  await verifyCleared();
  for (const result of ['closed','denied']) {
    await photo.check();
    await consent(result);
    await login.click();
    await verifyScope(true);
    await verifyCleared();
    await readOnly();
    await logout.click();
  }
  // Accepting the required scopes alone must still load the report.
  await photo.check();
  await consent('drive.appdata');
  await login.click();
  await verifyScope(true);
  await report.waitFor();
  assert.ok(await edit.isDisabled());
  assert.equal(reads.profile,0);
  await logout.click();
  await photo.check();
  await login.click();
  await verifyScope(true);
  await page.locator('#profile-edit:enabled').waitFor();
  assert.equal(reads.profile,1);
  // Switching accounts must never carry the previous person's choice.
  await readOnly();
  await logout.click();
  for (const missing of basic) {
    const before = reads.report;
    await consent(missing);
    await login.click();
    await verifyCleared();
    assert.match(await page.locator('#notice').innerText(),/雲端硬碟檔案資訊和試算表/);
    assert.equal(reads.report,before);
  }
  await photo.check();
  await consent('delayed');
  await login.click();
  await logout.click();
  await verifyCleared();
  await readOnly();
  await page.evaluate(() => window.finishConsent());
  assert.ok(await edit.isDisabled());
  assert.equal(reads.profile,1);
  await logout.click();
  await verifyCleared();
  await photo.check();
  // Let the published assets finish before navigating or disposing their request context.
  await page.waitForLoadState('networkidle');
  await page.reload();
  await login.waitFor();
  await verifyCleared();
  for (const [result,seconds] of [['short',20],['',15*60]]) {
    await consent(result);
    await readOnly();
    await page.clock.fastForward(seconds*1000);
    await verifyCleared();
    assert.match(await page.locator('#notice').innerText(),/登入已到期/);
  }
  await readOnly();
  await logout.click();
  await page.waitForLoadState('networkidle');
}
