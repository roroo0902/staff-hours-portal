export const portalHome = 'https://roroo0902.github.io/staff-hours-portal/';

export function browserContext({userAgent = '', userAgentData, platform, maxTouchPoints = 0}) {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || userAgentData?.mobile === true ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
  // Some in-app tabs look identical to Safari or Chrome. Keep normal sign-in available in that case.
  const appMarker = /\b(?:Line\/|FBAN\/|FBAV\/|FB_IAB\/|Instagram\b|MicroMessenger\/)/i.test(userAgent);
  const androidWebView = /Android/i.test(userAgent) && /;\s*wv\)/i.test(userAgent);
  return {mobile, embedded: mobile && (appMarker || androidWebView)};
}

export async function copyPortalHome(browserNavigator, input) {
  try {
    await browserNavigator.clipboard.writeText(portalHome);
    input.hidden = true;
    return '已複製查詢網址。';
  } catch {
    input.value = portalHome;
    input.hidden = false;
    input.focus();
    input.select();
    return '網址已選取，請手動複製。';
  }
}
