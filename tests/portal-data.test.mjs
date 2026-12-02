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
const weekFields = ['員工','週次','起日','迄日','應上班 h','實際打卡 h','加班加成 h','差額 h','待核天數','核對狀態'];
const firstWeek = [data[0], '1', '2026/01/01', '2026/01/04', '8.00', '', '0.00', '', '1', '待核對'];
const nextWeek = [data[0], '2', '2026/01/05', '2026/01/11', '4.00', '3.50', '待核對', '-0.50', '0', '已核對'];
function weeklySheet(monthly, weekly) {
  monthly[1][1] = '2026/01/01 ～ 2026/01/11';
  return Array.from({length:Math.max(monthly.length,weekly.length)},(_,i)=>{
    if (!weekly[i]) return monthly[i] ?? [];
    const left = Array(11).fill('');
    (monthly[i] ?? []).forEach((value,j)=>{left[j]=value;});
    return [...left,...weekly[i]];
  });
}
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
    assert.match(decodeURIComponent(u.pathname),/\/values\/'工時核對'!A1:U$/);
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
  assert.deepEqual(report.rows[0],{name:'測試帳號',type:'月薪',scheduled:8,actual:null,premium:0,difference:null,pendingDays:1,status:'待核對',weeks:[]});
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

test('weekly report uses one Sheets read, sorts weeks and preserves unknown values', async t => {
  const monthly = employeeRows();
  monthly.find(row=>row[0]==='實際－應上 h')[1]='-0.50';
  const requests = responses(t, [{files:[employee]}], weeklySheet(monthly, [weekFields,nextWeek,firstWeek]));
  const {rows} = await loadReport('test-only', config);
  assert.equal(requests.length,2);
  assert.equal(rows[0].difference,-0.5);
  assert.deepEqual(rows[0].weeks, [
    {week:1,start:'2026/01/01',end:'2026/01/04',scheduled:8,actual:null,premium:0,difference:null,pendingDays:1,status:'待核對'},
    {week:2,start:'2026/01/05',end:'2026/01/11',scheduled:4,actual:3.5,premium:'待核對',difference:-0.5,pendingDays:0,status:'已核對'},
  ]);
});

test('administrator receives each employee’s weeks under the matching monthly row', async t => {
  const second = '第二測試帳號';
  const third = '第三測試帳號';
  const monthly = [...adminRows(),[second,...data.slice(1)],[third,...data.slice(1)]];
  const weekly = [weekFields,[second,...firstWeek.slice(1)],firstWeek,nextWeek];
  responses(t,[{files:[administrator]}],weeklySheet(monthly,weekly));
  const {rows} = await loadReport('test-only',config);
  assert.deepEqual(rows.map(row=>[row.name,row.weeks.map(week=>week.week)]),[[data[0],[1,2]],[second,[1]],[third,[]]]);
});

test('weekly table with header only preserves the existing monthly report', async t => {
  responses(t,[{files:[employee]}],weeklySheet(employeeRows(),[weekFields]));
  const {rows} = await loadReport('test-only',config);
  assert.deepEqual(rows[0].weeks,[]);
  assert.equal(rows[0].scheduled,8);
});

test('weekly overview continuing below the monthly table creates no extra employees', async t => {
  const staff = Array.from({length:6},(_,i)=>'測試成員'+(i+1));
  const monthly = [...adminRows().slice(0,5),...staff.map(name=>[name,...data.slice(1)])];
  const weekly = [weekFields,...staff.flatMap(name=>[
    [name,...firstWeek.slice(1)], [name,...nextWeek.slice(1)],
  ])];
  responses(t,[{files:[administrator]}],weeklySheet(monthly,weekly));
  const {rows} = await loadReport('test-only',config);
  assert.equal(rows.length,staff.length);
  assert.ok(rows.every(row=>row.weeks.length===2));
});

const replace = (values,index,value) => values.map((cell,i)=>i===index?value:cell);
for (const [scenario,weekly] of [
  ['another person appears in an employee report',[weekFields,firstWeek,replace(firstWeek,0,'其他測試帳號')]],
  ['weekly data exists without headers',[[],firstWeek]],
  ['weekly table column is mislabeled',[replace(weekFields,6,'其他工時'),firstWeek]],
  ['unknown weekly numeric format',[weekFields,replace(firstWeek,5,'#REF!')]],
  ['invalid calendar date',[weekFields,replace(firstWeek,2,'2026/02/30')]],
  ['weekly period outside the current report',[weekFields,replace(firstWeek,2,'2025/12/31')]],
  ['same person has duplicate week numbers',[weekFields,firstWeek,firstWeek]],
  ['week number is missing from the sequence',[weekFields,nextWeek]],
  ['weekly dates overlap',[weekFields,firstWeek,replace(nextWeek,2,'2026/01/04')]],
  ['weekly status is missing',[weekFields,firstWeek.slice(0,-1)]],
]) {
  test(scenario, async t => {
    responses(t,[{files:[employee]}],weeklySheet(employeeRows(),weekly));
    await assert.rejects(loadReport('test-only',config),{code:'format'});
  });
}

test('an unknown weekly subject is also rejected in the overview', async t => {
  const sheet = weeklySheet(adminRows(),[weekFields,replace(firstWeek,0,'未列於月報')]);
  responses(t,[{files:[administrator]}],sheet);
  await assert.rejects(loadReport('test-only',config),{code:'format'});
});

