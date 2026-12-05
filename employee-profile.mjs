export const PROFILE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const files = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const filename = 'staff-hours-profile-v1.json';
const el = name => document.getElementById('profile-' + name);
const dialog = el('dialog');
let session;
let draftPhoto = '';
let selection = 0;
const blank = () => ({photo: '', handle: ''});

function instagram(value) {
  let handle = value.trim();
  if (!handle) return '';
  if (/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i.test(handle)) {
    const url = new URL(/^https?:/i.test(handle) ? handle : 'https://' + handle);
    handle = url.pathname.replace(/^\//, '').replace(/\/$/, '');
  } else handle = handle.replace(/^@/, '');
  if (!/^[a-z\d_](?:[a-z\d._]{0,28}[a-z\d_])?$/i.test(handle) || handle.includes('..')) {
    throw Error('請輸入有效的 IG 帳號或個人頁連結。');
  }
  return handle.toLowerCase();
}

async function drive(s, url, options = {}) {
  const response = await fetch(url, {...options, headers: {
    ...options.headers, Authorization: 'Bearer ' + s.token,
  }, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: s.signal});
  if (!response.ok) throw Error('Google Drive 無法完成這次操作。');
  return response.json();
}

async function find(s) {
  const url = new URL(files);
  url.search = new URLSearchParams({spaces:'appDataFolder', q:"trashed = false and name = '" + filename + "'",
    fields:'files(id)', orderBy:'modifiedTime desc', pageSize:'1'});
  const list = await drive(s, url);
  if (!Array.isArray(list.files)) throw Error('無法讀取清單。');
  const id = list.files[0]?.id;
  if (id !== undefined && !/^[\w-]+$/.test(id)) throw Error('無法辨識設定檔。');
  return id || '';
}

function showAvatar(node, name, photo) {
  if (!photo) { node.textContent = name.slice(-2); return; }
  const image = document.createElement('img');
  image.alt = '';
  image.src = photo;
  node.replaceChildren(image);
}

function render(s) {
  const {name, profile} = s;
  const avatar = el('avatar'), ig = el('ig');
  showAvatar(avatar, name, profile.photo);
  el('name').textContent = name;
  avatar.setAttribute('aria-label', name + (profile.handle ? '的 Instagram（另開視窗）' : '的大頭照'));
  ig.hidden = !profile.handle;
  if (profile.handle) {
    avatar.href = ig.href = 'https://www.instagram.com/' + profile.handle + '/';
    ig.textContent = '@' + profile.handle;
  } else {
    avatar.removeAttribute('href');
    ig.removeAttribute('href');
    ig.textContent = '';
  }
}

export function hideProfile() {
  session = null;
  selection++;
  draftPhoto = '';
  if (dialog.open) dialog.close();
  el('form').reset();
  el('card').hidden = true;
  for (const name of ['avatar','name','ig','status','message','preview']) el(name).replaceChildren();
  el('avatar').removeAttribute('aria-label');
  for (const name of ['avatar','ig']) el(name).removeAttribute('href');
}

export async function showProfile(name, token, granted, signal) {
  hideProfile();
  const s = session = {name, token, signal, profile:blank(), id:'', ready:false};
  render(s);
  el('card').hidden = false;
  el('edit').disabled = true;
  if (!granted) {
    el('status').textContent = '若要設定大頭照，請重新登入並允許儲存應用程式資料。';
    return;
  }
  try {
    s.id = await find(s);
    if (s.id) {
      const data = await drive(s, files + '/' + s.id + '?alt=media');
      const photo = data.photo || '';
      if (typeof photo !== 'string' || photo.length > 350000 ||
          (photo && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))) throw Error('照片格式錯誤。');
      s.profile = {photo, handle:instagram(data.handle || '')};
    }
    if (s !== session) return;
    s.ready = true;
    render(s);
    el('edit').disabled = false;
  } catch {
    if (s === session) el('status').textContent = '個人設定讀取失敗。請按「重新整理」再試。';
  }
}

function preview() {
  showAvatar(el('preview'), session.name, draftPhoto);
  el('remove').hidden = !draftPhoto;
}

el('edit').onclick = () => {
  if (!session?.ready) return;
  el('form').reset();
  for (const control of el('form').elements) control.disabled = false;
  el('handle').value = session.profile.handle ? '@' + session.profile.handle : '';
  draftPhoto = session.profile.photo;
  el('save').disabled = false;
  el('message').textContent = '';
  preview();
  dialog.showModal();
};

el('cancel').onclick = () => dialog.close();
dialog.addEventListener('close', () => { selection++; draftPhoto = ''; el('form').reset(); el('preview').replaceChildren(); });
el('remove').onclick = () => {
  selection++;
  draftPhoto = '';
  el('file').value = '';
  el('save').disabled = false;
  el('message').textContent = '';
  preview();
};

el('file').onchange = async () => {
  const file = el('file').files[0];
  if (!file) return;
  const current = ++selection;
  const url = URL.createObjectURL(file);
  el('save').disabled = true;
  try {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      throw Error('請選擇 20 MB 以下的 JPG、PNG 或 WebP 照片。');
    }
    const image = new Image();
    image.src = url;
    await image.decode();
    if (current !== selection || !dialog.open) return;
    const size = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,320,320);
    ctx.drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,320,320);
    draftPhoto = canvas.toDataURL('image/jpeg',.84);
    preview();
    el('message').textContent = '';
  } catch (error) {
    if (current === selection) el('message').textContent = error.name === 'Error' ? error.message : '照片無法開啟，請重新選擇。';
  } finally {
    URL.revokeObjectURL(url);
    if (current === selection) el('save').disabled = false;
  }
};

async function write(s, profile) {
  const id = s.id || await find(s);
  const body = JSON.stringify(profile);
  if (id) {
    await drive(s, upload + '/' + id + '?uploadType=media&fields=id', {
      method:'PATCH', headers:{'Content-Type':'application/json'}, body,
    });
    return id;
  }
  const boundary = 'profile_' + crypto.randomUUID();
  const parts = [JSON.stringify({name:filename, parents:['appDataFolder'], mimeType:'application/json'}),body];
  const multipart = parts.map(part => '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + part + '\r\n').join('') + '--' + boundary + '--';
  const created = await drive(s, upload + '?uploadType=multipart&fields=id', {
    method:'POST', headers:{'Content-Type':'multipart/related; boundary=' + boundary}, body:multipart,
  });
  if (!/^[\w-]+$/.test(created.id || '')) throw Error('儲存狀態待確認，請重新整理。');
  return created.id;
}

el('form').onsubmit = async event => {
  event.preventDefault();
  const s = session;
  if (!s?.ready || el('save').disabled) return;
  let handle;
  try { handle = instagram(el('handle').value); }
  catch { el('message').textContent = '請輸入有效的 IG 帳號或個人頁連結。'; el('handle').focus(); return; }
  const profile = {photo:draftPhoto, handle};
  const controls = [...el('form').elements];
  controls.forEach(control => { control.disabled = true; });
  s.saving = true;
  el('message').textContent = '儲存中…';
  try {
    s.id = await write(s, profile);
    if (s !== session) return;
    s.profile = profile;
    render(s);
    dialog.close();
    el('status').textContent = '已儲存個人設定。';
  } catch {
    if (s === session) el('message').textContent = '儲存失敗，請再試一次。';
  } finally {
    s.saving = false;
    if (s === session) controls.forEach(control => { control.disabled = false; });
  }
};
dialog.addEventListener('cancel', event => { if (session?.saving) event.preventDefault(); });
