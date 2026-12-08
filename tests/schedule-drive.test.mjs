import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createScheduleDrive} from '../schedule-drive.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const folderId = 'fixture-folder';
const file = new File(['%PDF-1.7\nschedule fixture\n%%EOF'], '202611 班表.pdf',{type:'application/pdf'});
const png = new File([new Uint8Array([137,80,78,71,13,10,26,10,10])], 'image.png',{type:'image/png'});

async function withDrive(options, check) {
  const controller = new AbortController();
  const originals = {fetch:globalThis.fetch, window:globalThis.window};
  const items = new Map(), grants=[], calls=[];
  const folder = {id:folderId,name:'診所自動排班系統－備份',mimeType:'application/vnd.google-apps.folder',
    trashed:false,shared:false,capabilities:{canAddChildren:true},...options.folder};
  async function add(id, blob, parent=folderId, fields={}) {
    const meta = {id,name:blob.name,mimeType:blob.type,size:String(blob.size),parents:[parent],trashed:false,
      sha256Checksum:hash(Buffer.from(await blob.arrayBuffer())),modifiedTime:'2026-12-06T00:00:00Z',...fields};
    items.set(id,{blob,meta});
  }
  await add('november',file);
  await add('outside',file,'unrelated-folder');
  let next = 0, pending;
  let interrupt = options.interrupt;
  try {
    globalThis.window = {google:{accounts:{oauth2:{
      initTokenClient(config) { grants.push(config.scope);return {requestAccessToken() {
        config.callback({access_token:'schedule',expires_in:3600});
      }}; },
      hasGrantedAllScopes(){return true;}
    }}}};
    globalThis.fetch = async (input,init) => {
      const url = new URL(input);
      const method = init.method || 'GET', path=url.pathname;
      calls.push([method,path]);
      assert.equal(url.origin,'https://www.googleapis.com');
      assert.equal(init.signal,controller.signal);
      if (path.endsWith('/about')) {
        return Response.json({user:{permissionId:init.headers.Authorization === 'Bearer schedule' && options.wrongAccount ? 'other' : 'manager'}});
      }
      if (path === '/drive/v3/files') {
        const q=url.searchParams.get('q');
        if(q.includes('in parents')) return Response.json({files:[...items.values()].map(x => x.meta)
          .sort((a,b)=>b.modifiedTime.localeCompare(a.modifiedTime))});
        return Response.json({files:[{...folder,id:'same-name-other-id'},folder]});
      }
      if (path === '/drive/v3/files/generateIds') return Response.json({ids:['generated-'+(++next)]});
      if (path.startsWith('/drive/v3/files/')) {
        const record=items.get(path.split('/').at(-1));
        if (!record) return new Response(null,{status:404});
        if (url.searchParams.has('alt')) return new Response(record.blob);
        return Response.json(record.meta);
      }
      if(path === '/upload/drive/v3/files') {
        if(method === 'POST'){
          pending=JSON.parse(init.body);
          assert.equal(pending.parents[0],folderId);
          return new Response(null,{headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture'}});
        }
        assert.equal(method,'PUT');
        assert.equal(init.body.name,pending.name);
        if (interrupt !== 'before') await add(pending.id,init.body);
        if (interrupt) { interrupt=null; throw Error('connection lost'); }
        return Response.json({id:pending.id});
      }
      throw Error('Unexpected Drive path');
    };
    const service=createScheduleDrive({clientId:'fixture',folderFingerprint:hash(folderId),portalToken:'login',
      isActive:()=>!controller.signal.aborted,signal:controller.signal});
    await check({service,items,grants,calls,controller,add});
  } finally {
    controller.abort();
    globalThis.fetch=originals.fetch;
    if (originals.window===undefined) delete globalThis.window;
    else globalThis.window=originals.window;
  }
}

test('reads authorized originals after listing only the pinned backup folder',()=>withDrive({},async ({service,grants,calls})=>{
  assert.deepEqual((await service.listBackups()).map(f=>f.id),['november']);
  assert.deepEqual(grants,[]);
  const saved=await service.readBackup('november');
  assert.equal(saved.file.name,file.name);
  assert.equal(await saved.file.text(),await file.text());
  assert.deepEqual(grants,['https://www.googleapis.com/auth/drive.readonly']);
  await assert.rejects(service.readBackup('outside'),/不在指定/);
  assert.ok(calls.every(([method])=>method==='GET'));
}));

test('archive lists one verified-identical copy while keeping different versions and unknown checksums',()=>
  withDrive({},async ({service,calls,add})=>{
    const fields={modifiedTime:'2026-12-07T00:00:00Z'};
    await add('copy-b',file,folderId,fields);
    await add('copy-a',file,folderId,fields);
    await add('revised',new File(['%PDF-1.7\nrevised'],file.name,{type:file.type}),folderId,fields);
    await add('renamed',new File([file],'另一份班表.pdf',{type:file.type}),folderId,fields);
    await add('other-format',new File([file],file.name,{type:'image/png'}),folderId,fields);
    await add('unknown-1',file,folderId,{...fields,sha256Checksum:undefined});
    await add('unknown-2',file,folderId,{...fields,sha256Checksum:undefined});
    await add('invalid-1',file,folderId,{...fields,sha256Checksum:'unverified'});
    await add('invalid-2',file,folderId,{...fields,sha256Checksum:'unverified'});
    const backups=await service.listBackups();
    assert.deepEqual(backups.map(backup=>backup.id).sort(),
      ['copy-a','invalid-1','invalid-2','other-format','renamed','revised','unknown-1','unknown-2']);
    assert.equal(await (await service.readBackup('copy-b')).file.text(),await file.text());
    assert.ok(calls.every(([method])=>method==='GET'));
  }));

test('uploads file bytes, reads back the saved ID, and reuses prior originals',()=>withDrive({},async ({service,calls,grants})=>{
  assert.equal((await service.backupFile(file)).reused,true);
  const fresh=await service.backupFile(png);
  assert.equal(fresh.reused,false);
  assert.equal((await service.backupFile(png)).id,fresh.id);
  assert.deepEqual(calls.filter(([method])=>method!=='GET').map(([method])=>method),['POST','PUT']);
  assert.ok(calls.some(([method,path])=>method==='GET' && path.endsWith('/'+fresh.id)));
  assert.equal(grants.length,1);
}));

test('a lost response after commit is resolved by reading the exact ID without resending bytes',()=>
  withDrive({interrupt:'after'},async ({service,calls})=>{
    assert.equal((await service.backupFile(png)).id,'generated-1');
    assert.equal(calls.filter(([method])=>method==='PUT').length,1);
  }));

test('a manual retry after uncertain failure keeps the reserved file ID',()=>
  withDrive({interrupt:'before'},async ({service,calls})=>{
    await assert.rejects(service.backupFile(png),/尚未讀回/);
    assert.equal((await service.backupFile(png)).id,'generated-1');
    assert.equal(calls.filter(([,p])=>p.endsWith('generateIds')).length,1);
  }));

test('blocks another OAuth account and an expired session before Drive writes',()=>
  withDrive({wrongAccount:true},async ({service,calls,controller})=>{
    await assert.rejects(service.backupFile(png),/相同的 Google 帳號/);
    controller.abort();
    await assert.rejects(service.listBackups(),/登入已結束/);
    assert.ok(calls.every(([method,path])=>method==='GET' && path.endsWith('about')));
  }));

test('blocks a public destination and rejects a renamed non-PDF',()=>
  withDrive({folder:{shared:true,permissions:[{type:'anyone'}]}},async ({service,calls})=>{
    await assert.rejects(service.backupFile(png),/分享範圍/);
    await assert.rejects(service.backupFile(new File(['plain text'],'renamed.pdf',{type:'application/pdf'})),/格式不符/);
    assert.ok(calls.every(([method])=>method==='GET'));
  }));
