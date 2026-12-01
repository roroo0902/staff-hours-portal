import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadReport} from '../portal-data.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const config = {issuerFingerprint: hash('test-issuer'), adminFileFingerprint: hash('overview-fixture')};
const prefix = '診所月累計工時查詢・';
const fields = ['員工','類型','應上班 h','實際打卡 h','加班加成 h','含加成 h','實際－應上 h','待核天數','核對狀態','待核日期（日）'];
const data = ['測試帳號','月薪','8.00','','0.00','','','1','待核對',''];
const file = (id, suffix, own = false) => ({
  id, name:prefix+suffix, trashed:false, mimeType:'application/vnd.google-apps.spreadsheet',
  owners:[{permissionId:'test-issuer'}], ownedByMe:own,
});
const employee = file('employee-fixture',data[0]);
const administrator = file('overview-fixture','全員總覽',true);
const metaRows = title => [[title],['核對期間','2026/01/01 ～ 2026/01/04'],['資料更新（台灣時間）','2026/01/04 19:00'],[]];
const employeeRows = () => [...metaRows(employee.name), ['項目','目前累計'], ...fields.map((s,i)=>[s,data[i]])];
const adminRows = () => [...metaRows(administrator.name), fields, data];
function responses(t, pages, values) {
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const u = new URL(url);
    requests.push(u);
    assert.equal(options.headers.Authorization,'Bearer test-only');
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');
    if(u.hostname === 'www.googleapis.com') {
      assert.equal(u.pathname,'/drive/v3/files');
      assert.match(u.searchParams.get('q'),/trashed = false/);
      const page = pages.shift();
      assert.ok(page, 'too many list requests');
      return Response.json(page.body ?? page,{status:page.status ?? 200});
    }
    assert.equal(u.hostname,'sheets.googleapis.com');
    assert.ok(values,'read attempted before authorizing a single file');
    return Response.json({values});
  });
  return requests;
}
test('a single trusted reader report works without access to its private parent',async t=>{
  const impostor = {...employee,id:'copy-fixture',owners:[{permissionId:'untrusted'}]};
  const requests=responses(t,[{files:[impostor],nextPageToken:'p2'},{files:[employee]}], employeeRows());
  const report=await loadReport('test-only',config);
  assert.equal(report.role,'employee');
  assert.deepEqual(report.rows[0],{name:'測試帳號',type:'月薪',scheduled:8,actual:null,premium:0,pendingDays:1,status:'待核對'});
  assert.equal(requests[1].searchParams.get('pageToken'),'p2');
  assert.ok(requests[2].pathname.includes('employee-fixture'));
});
test('verified overview owner reads the admin view exclusively',async t=>{
  const requests=responses(t,[{files:[{...employee,ownedByMe:true},administrator]}],adminRows());
  const report=await loadReport('test-only',config);
  assert.equal(report.role,'admin');
  assert.equal(requests.length,2);
  assert.equal(report.rows.length,1);
});
for(const [label, files, error] of [
  ['unrecognized owner',[{...employee,owners:[{permissionId:'untrusted'}]}],'unavailable'],
  ['missing owner', [{...employee,owners:[]}], 'unavailable'],
  ['non-owner viewing admin file',[{...administrator,ownedByMe:false},employee],'forbidden'],
  ['same-title unverified admin id',[{...administrator,id:'copy-fixture'}],'forbidden'],
  ['multiple reader files',[employee,file('another-fixture','另一測試')],'ambiguous'],
  ['an owned individual file is no evidence of the admin role',[{...employee,ownedByMe:true}],'unavailable'],
  ['trashed file, shortcut or non-Sheets MIME',[
    {...employee,trashed:true}, {...employee,shortcutDetails:{targetId:'unknown'}}, {...employee,mimeType:'text/csv'}],'unavailable'],
]){
  test(label,async t=>{
    const requests=responses(t,[{files}]);
    await assert.rejects(loadReport('test-only',config),{code:error});
    assert.equal(requests.length,1);
  });
}
test('incomplete drive search fails closed',async t=>{
  const requests=responses(t,[{files:[employee],incompleteSearch:true}]);
  await assert.rejects(loadReport('test-only',config),{code:'service'});
  assert.equal(requests.length,1);
});
test('unknown values stay distinct from zero',async t=>{
  const sheet=employeeRows();
  sheet.find(row=>row[0]==='實際打卡 h')[1]='待核對';
  responses(t,[{files:[employee]}],sheet);
  assert.equal((await loadReport('test-only',config)).rows[0].actual,'待核對');
});
test('personal title and returned subject must match',async t=>{
  const sheet=employeeRows();
  sheet.find(row=>row[0]==='員工')[1]='錯誤對象';
  responses(t,[{files:[employee]}],sheet);
  await assert.rejects(loadReport('test-only',config),{code:'format'});
});
test('cleared or withdrawn private report cannot be parsed as data',async t=>{
  responses(t,[{files:[employee]}],[['查詢暫停，請聯絡管理者。']]);
  await assert.rejects(loadReport('test-only',config),{code:'format'});
});
test('a conflicting identity on admin and reader candidates fails closed',async t=>{
  responses(t,[{files:[administrator,employee]}]);
  await assert.rejects(loadReport('test-only',config),{code:'ambiguous'});
});
test('invalid or expired token stops before sheet access',async t=>{
  const requests=responses(t,[{status:401,body:{}}]);
  await assert.rejects(loadReport('test-only',config),{code:'auth'});
  assert.equal(requests.length,1);
});

