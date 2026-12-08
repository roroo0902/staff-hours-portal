const drive = 'https://www.googleapis.com/drive/v3';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const readScope = 'https://www.googleapis.com/auth/drive.readonly';
const fileScope = 'https://www.googleapis.com/auth/drive.file';
const folderName = '診所自動排班系統－備份';
const folderType = 'application/vnd.google-apps.folder';
const supported = new Set(['image/jpeg','image/png','application/pdf']);
const fileFields = 'id,name,mimeType,parents,trashed,size,sha256Checksum,modifiedTime';
const validId = id => typeof id === 'string' && /^[\w-]+$/.test(id);

async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

function validMember(item, folderId) {
  return validId(item?.id) && item.trashed === false && item.parents?.length === 1 &&
    item.parents[0] === folderId && supported.has(item.mimeType);
}

function asBackup(item) {
  return {id:item.id, name:item.name, mimeType:item.mimeType, modifiedTime:item.modifiedTime,
    webViewLink:'https://drive.google.com/file/d/' + item.id + '/view'};
}

function confirmFormat(bytes, file) {
  const type = {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',pdf:'application/pdf'}[
    file.name.split('.').at(-1).toLowerCase()];
  const marker = Array.from(new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength))).join(',');
  const valid = type === 'image/jpeg' && marker.startsWith('255,216,255,') ||
    type === 'image/png' && marker === '137,80,78,71,13,10,26,10' ||
    type === 'application/pdf' && new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-');
  if (!valid || file.type && file.type !== type && file.type !== 'application/octet-stream') {
    throw Error('檔案內容與 JPG、PNG 或 PDF 格式不符。');
  }
  return type;
}

export function createScheduleDrive({clientId,folderFingerprint,portalToken,isActive,signal}) {
  let grant;
  const pendingIds = new Map();
  function active() {
    if (signal.aborted || !isActive()) throw Error('管理員登入已結束，請重新登入。');
  }

  async function request(token, url, options={}) {
    active();
    const response = await fetch(url, {...options, signal, headers:{...options.headers, Authorization:'Bearer ' + token},
      credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer'});
    active();
    if (!response.ok) {
      if (response.status === 401) grant = null;
      const message = {401:'Google 授權已到期，請重新授權或登入。',
        403:'Google 未允許此帳號操作指定備份資料夾。',
        404:'此帳號找不到指定的備份檔案或資料夾。'}[response.status];
      throw Object.assign(Error(message || 'Google Drive 暫時無法完成操作（' + response.status + '）。'), {status:response.status});
    }
    return response;
  }

  async function authorize(write) {
    active();
    if (grant && grant.expires > Date.now() && (!write || grant.write)) return grant.token;
    const scopes = write ? [readScope,fileScope] : [readScope];
    // Start the popup synchronously inside the administrator's click. Do not reuse the new
    // token until its Drive account has been matched to the session that passed the role check.
    const oauth = window.google.accounts.oauth2;
    const response = await new Promise((resolve,reject) => {
      const client = oauth.initTokenClient({client_id:clientId,scope:scopes.join(' '),include_granted_scopes:false,
        prompt:'select_account',callback:resolve,
        error_callback:() => reject(Error('Google 授權視窗未完成，請重新按一次。'))});
      client.requestAccessToken();
    });
    active();
    const seconds = Number(response.expires_in);
    if (response.error || !response.access_token || !oauth.hasGrantedAllScopes(response,...scopes) ||
        !Number.isFinite(seconds) || seconds <= 0) throw Error('尚未授予班表所需的 Google Drive 權限。');
    const account = async token => (await (await request(token, drive+'/about?fields=user(permissionId)')).json()).user?.permissionId;
    const [original,selected] = await Promise.all([account(portalToken),account(response.access_token)]);
    if (!original || original !== selected) throw Error('請選擇與目前登入的管理員相同的 Google 帳號。');
    active();
    grant = {token:response.access_token, expires:Date.now()+(seconds-10)*1000, write};
    return grant.token;
  }

  async function list(q, fields) {
    const params = new URLSearchParams({q,spaces:'drive',corpora:'user',pageSize:'100',
      fields:'nextPageToken,incompleteSearch,files('+fields+')',orderBy:'modifiedTime desc'});
    const rows = [], seen = new Set();
    do {
      const page = await (await request(portalToken, drive+'/files?'+params)).json();
      if (!Array.isArray(page.files) || page.incompleteSearch || seen.has(page.nextPageToken)) {
        throw Error('無法完整列出備份資料夾，請重新整理。');
      }
      rows.push(...page.files);
      if (!page.nextPageToken) return rows;
      seen.add(page.nextPageToken);
      params.set('pageToken',page.nextPageToken);
    } while (true);
  }

  async function folder(write=false) {
    const matches = await list("trashed = false and mimeType = '"+folderType+"' and name = '"+folderName+"'",
      'id,name,mimeType,trashed,shared,permissions(type),capabilities(canAddChildren)');
    for (const item of matches) {
      if (item.name !== folderName || item.mimeType !== folderType || item.trashed !== false || !validId(item.id) ||
          await sha256(new TextEncoder().encode(item.id)) !== folderFingerprint) continue;
      if (write && !item.capabilities?.canAddChildren) throw Error('此管理員帳號無法在指定資料夾新增備份。');
      if (write && item.shared !== false && (!item.permissions?.length ||
          item.permissions.some(p => ['anyone','domain'].includes(p.type)))) {
        throw Error('備份資料夾的分享範圍需由管理員核對。');
      }
      return item.id;
    }
    throw Error('目前管理員帳號無法讀取指定的「診所自動排班系統－備份」。');
  }

  async function members(folderId) {
    const types = Array.from(supported, type => "mimeType = '"+type+"'").join(' or ');
    return (await list("'"+folderId+"' in parents and trashed = false and ("+types+")", fileFields))
      .filter(item => validMember(item,folderId));
  }

  async function listBackups() {
    const items = await members(await folder());
    items.sort((a,b) => (Date.parse(b.modifiedTime) || 0) - (Date.parse(a.modifiedTime) || 0)
      || a.id.localeCompare(b.id, 'en'));
    const seen = new Set();
    return items.filter(item => {
      if (!/^[a-f0-9]{64}$/.test(item.sha256Checksum || '')) return true;
      const key = JSON.stringify([item.name,item.mimeType,item.sha256Checksum]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(asBackup);
  }

  async function metadata(id, folderId, token=portalToken) {
    if (!validId(id)) throw Error('備份檔案識別碼無效。');
    const item = await (await request(token, drive+'/files/'+id+'?fields='+fileFields)).json();
    if (item.id !== id || !validMember(item,folderId)) throw Error('檔案不在指定的備份資料夾或格式已變更。');
    return item;
  }

  async function download(token,item,folderId) {
    const blob = await (await request(token, drive+'/files/'+item.id+'?alt=media')).blob();
    const current = await metadata(item.id,folderId);
    if (current.modifiedTime !== item.modifiedTime || current.name !== item.name ||
        current.mimeType !== item.mimeType || blob.size !== Number(current.size) ||
        (current.sha256Checksum && await sha256(await blob.arrayBuffer()) !== current.sha256Checksum)) {
      throw Error('讀取期間檔案有變動或校驗失敗，請重新選取。');
    }
    return new File([blob], current.name, {type:current.mimeType});
  }

  async function readBackup(id) {
    const token = await authorize(false);
    const folderId = await folder();
    const item = await metadata(id,folderId);
    const file = await download(token,item,folderId);
    active();
    return {...asBackup(item),file};
  }

  async function storeFile(token,file,type,hash,folderId) {
    const key = hash + ':' + file.name;
    async function verify(id,reused) {
      const item = await metadata(id,folderId);
      const savedHash = item.sha256Checksum || await sha256(await (await download(token,item,folderId)).arrayBuffer());
      if (item.name !== file.name || item.mimeType !== type || Number(item.size) !== file.size || savedHash !== hash) {
        throw Error('備份讀回與所選原檔不符，請核對備份資料夾。');
      }
      pendingIds.delete(key);
      return {...asBackup(item),reused};
    }

    const files = await members(folderId);
    const duplicate = files.find(item => item.name === file.name && item.mimeType === type && item.sha256Checksum === hash);
    if (duplicate) return verify(duplicate.id,true);
    let id = pendingIds.get(key);
    if (id) {
      try { return await verify(id,true); }
      catch (err) { if (err.status !== 404) throw err; }
    } else {
      const ids = await (await request(token, drive+'/files/generateIds?count=1&space=drive&type=files')).json();
      id = ids.ids?.[0];
      if (!validId(id)) throw Error('Google 未提供備份檔案識別碼。');
      pendingIds.set(key,id);
    }

    // A pre-generated ID makes retrying an uncertain upload safe. Never overwrite an existing original.
    try {
      const session = await request(token,upload+'?uploadType=resumable&fields=id',{
        method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':type,
          'X-Upload-Content-Length':String(file.size)},body:JSON.stringify({id,name:file.name,mimeType:type,parents:[folderId]})});
      const location = new URL(session.headers.get('Location') || '',upload);
      if (!['www.googleapis.com','content.googleapis.com'].includes(location.hostname) || location.protocol !== 'https:' ||
          location.origin !== 'https://'+location.hostname || !location.pathname.startsWith('/upload/drive/') ||
          !location.searchParams.has('upload_id')) throw Error('Google 未提供可用的備份上傳連線。');
      await request(token,location,{method:'PUT',headers:{'Content-Type':type},body:file});
    } catch (error) {
      if (signal.aborted) throw error;
      // Check this exact ID after interrupted responses or duplicate-ID conflicts. No automatic second write.
      try { return await verify(id,false); } catch (readError) {
        if (readError.status !== 404) throw readError;
      }
      if (error.status === 403 || error.status === 401) throw error;
      throw Error('尚未讀回這次備份。可重新選取同一檔案，系統會先查核原備份。');
    }
    return verify(id,false);
  }

  async function backupFile(file) {
    if (!file?.size || typeof file.name !== 'string') throw Error('請先選擇有內容的班表檔案。');
    const token = await authorize(true);
    const bytes = await file.arrayBuffer();
    const type = confirmFormat(bytes,file);
    const hash = await sha256(bytes);
    const id = await folder(true);
    const run = () => storeFile(token,file,type,hash,id);
    return globalThis.navigator?.locks
      ? navigator.locks.request('clinic-schedule-backup-'+hash,{signal},run) : run();
  }

  signal.addEventListener('abort', () => {grant=null;pendingIds.clear();}, {once:true});
  return {signal, listBackups, readBackup, backupFile};
}
