import test from 'node:test';
import assert from 'node:assert/strict';
import {browserContext, copyPortalHome, portalHome} from '../login-browser.mjs';

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/138.0.0.0 Mobile Safari/537.36';
const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0.0.0 Safari/537.36';
for (const [label, userAgent] of [
  ['LINE', iphone + ' Safari/604.1 Line/15.6.3'],
  ['Facebook', iphone + ' [FBAN/FBIOS;FBAV/500]'],
  ['Messenger', android + ' [FB_IAB/MESSENGER;FBAV/500]'],
  ['Instagram', iphone + ' Instagram 382.0'],
  ['Android WebView', android.replace('Pixel 8)', 'Pixel 8; wv)')],
]) test(label + ' receives the external-browser instructions', () => {
  assert.deepEqual(browserContext({userAgent}), {mobile:true, embedded:true});
});

for (const userAgent of [iphone, iphone + ' Version/18.4 Safari/604.1', iphone + ' CriOS/138.0 Safari/604.1', android]) {
  test('normal or unidentifiable mobile browser keeps sign-in: ' + userAgent.slice(-28), () => {
    assert.deepEqual(browserContext({userAgent}), {mobile:true, embedded:false});
  });
}
test('desktop stays unchanged and desktop-mode iPad still offers help', () => {
  assert.deepEqual(browserContext({userAgent:desktop}), {mobile:false, embedded:false});
  assert.deepEqual(browserContext({userAgent:'Mozilla/5.0 (Macintosh)',platform:'MacIntel',maxTouchPoints:5}), {mobile:true, embedded:false});
});

test('copies only the canonical public home', async () => {
  const copied = [];
  const input = {hidden:false};
  const status = await copyPortalHome({clipboard:{writeText: async value => copied.push(value)}},input);
  assert.deepEqual(copied, ['https://roroo0902.github.io/staff-hours-portal/']);
  assert.ok(input.hidden);
  assert.match(status, /已複製/);
});

for (const [label, browserNavigator] of [
  ['missing', {}],
  ['denied', {clipboard:{writeText: async () => { throw new Error('denied'); }}}],
  ['restricted', {get clipboard() { throw new Error('blocked'); }}],
]) test('manual URL selection when clipboard is ' + label, async () => {
  const calls = [];
  const input = {hidden:true, focus:() => calls.push('focus'),select:() => calls.push('select')};
  assert.match(await copyPortalHome(browserNavigator, input), /手動複製/);
  assert.equal(input.value, portalHome);
  assert.equal(input.hidden, false);
  assert.deepEqual(calls, ['focus','select']);
});
