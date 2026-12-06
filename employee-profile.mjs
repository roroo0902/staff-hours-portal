export const PROFILE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const files = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const filename = 'staff-hours-profile-v1.json';
const el = name => document.getElementById('profile-' + name);
const dialog = el('dialog');
let session;
let draftPhoto = '';
let selection = 0;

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
  const avatar = el('avatar');
  showAvatar(avatar, s.name, s.photo);
  avatar.setAttribute('aria-label', s.name + '的大頭照');
  el('name').textContent = s.name;
}

export function hideProfile() {
  session = null;
  selection++;
  draftPhoto = '';
  if (dialog.open) dialog.close();
  el('form').reset();
  el('card').hidden = true;
  for (const name of ['avatar','name','status','message','preview']) el(name).replaceChildren();
  el('avatar').removeAttribute('aria-label');
}

export async function showProfile(name, token, granted, signal) {
  hideProfile();
  const s = session = {name, token, signal, photo:'', id:'', ready:false};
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
      s.photo = photo;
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
  draftPhoto = session.photo;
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

async function write(s, photo) {
  const id = s.id || await find(s);
  const body = JSON.stringify({photo});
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
  const photo = draftPhoto;
  const controls = [...el('form').elements];
  controls.forEach(control => { control.disabled = true; });
  s.saving = true;
  el('message').textContent = '儲存中…';
  try {
    s.id = await write(s, photo);
    if (s !== session) return;
    s.photo = photo;
    render(s);
    dialog.close();
    el('status').textContent = photo ? '已儲存大頭照。' : '已移除大頭照。';
  } catch {
    if (s === session) el('message').textContent = '儲存失敗，請再試一次。';
  } finally {
    s.saving = false;
    if (s === session) controls.forEach(control => { control.disabled = false; });
  }
};
dialog.addEventListener('cancel', event => { if (session?.saving) event.preventDefault(); });
