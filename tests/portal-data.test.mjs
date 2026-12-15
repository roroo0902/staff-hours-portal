import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadReport} from '../portal-data.mjs';
import {leaveFixture,registerColumns} from './leave-fixture.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const config = {
  issuerFingerprint: hash('test-issuer'),
  adminFileFingerprint: hash('overview-fixture'),
  adminReaderFingerprint: hash('test-overview-reader'),
};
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
const leaveFields = ['姓名','特休結算日','本期特休起日','本期特休額度（分鐘）','本期已休（分鐘）','剩餘特休（分鐘）','特休到期日'];
const exampleLeave = [data[0],'2026/01/31','2025/05/01','3330','1380','1950','2026/04/30'];
function withLeave(month, entries) {
  for (const [i, cells] of [leaveFields,...entries].entries()) {
    while (month[i].length < 22) month[i].push('');
    month[i].push(...cells);
  }
  return month;
}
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
function responses(t, pages, values, viewerId, register, history, daily) {
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const u = new URL(url);
    requests.push(u);
    assert.equal(options.headers.Authorization,'Bearer test-only');
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');
    if(u.hostname === 'www.googleapis.com') {
      if (u.pathname === '/drive/v3/about') {
        assert.equal(u.searchParams.get('fields'), 'user(permissionId)');
        assert.ok(viewerId, 'unexpected account identity request');
        return Response.json({user: {permissionId: viewerId}});
      }
      assert.equal(u.pathname,'/drive/v3/files');
      assert.match(u.searchParams.get('q'),/trashed = false/);
      assert.doesNotMatch(u.searchParams.get('fields'), /permissionIds/);
      const page = pages.shift();
      assert.ok(page, 'too many list requests');
      return Response.json(page.body ?? page,{status:page.status ?? 200});
    }
    assert.equal(u.hostname,'sheets.googleapis.com');
    if (decodeURIComponent(u.pathname).endsWith("/values/'每月紀錄'!A1:H")) {
      assert.ok(requests.at(-2).pathname.includes('/' + u.pathname.split('/')[3] + '/values/'));
      if (history?.status) return Response.json(history.body??{},{status:history.status});
      return Response.json({values:history??[]});
    }
    if (decodeURIComponent(u.pathname).endsWith("/values/'假別明細'!A1:L")) {
      assert.ok(requests.at(-2).pathname.includes('/' + u.pathname.split('/')[3] + '/values/'));
      if (register?.status) return Response.json(register.body ?? {},{status:register.status});
      return Response.json({values:register ?? []});
    }
    if (decodeURIComponent(u.pathname).endsWith("/values/'每日出勤明細'!A1:L")) {
      assert.equal(u.pathname.split('/')[3], requests.at(-2).pathname.split('/')[3]);
      return Response.json({values: daily ?? []});
    }
    assert.match(decodeURIComponent(u.pathname),/\/values\/'工時核對'!A1:AH$/);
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
  assert.deepEqual(report.rows[0],{name:'測試帳號',type:'月薪',scheduled:8,actual:null,premium:0,difference:null,hoursUnderReview:true,status:'待核對',totalHours:null,totalSeconds:null,gap:null,weeks:[],leave:null,attendance:null});
  assert.equal(requests[1].searchParams.get('pageToken'),'p2');
  assert.ok(requests[2].pathname.includes('employee-fixture'));
});

function withAttendance(month, entries) {
  const table=[['姓名','本月應上班天數','已上班天數','特休認列天數','其他假別認列天數'],...entries];
  table.forEach((cells,i)=>{
    while(month[i].length<29)month[i].push('');
    month[i].push(...cells);
  });
  return month;
}
test('day totals preserve fractional leave and can exceed the monthly target',async t=>{
  const month=withAttendance(employeeRows(),[[data[0],'21','20','1.5','0.5']]);
  responses(t,[{files:[employee]}],month);
  const report=await loadReport('test-only',config);
  assert.deepEqual(report.rows[0].attendance,{target:21,worked:20,annual:1.5,other:0.5});
});
test('missing day data is held for review while the verified hours remain available',async t=>{
  responses(t,[{files:[employee]}],withAttendance(employeeRows(),[[data[0],'待核對']]));
  assert.equal((await loadReport('test-only',config)).rows[0].attendance,null);
});
test('verified day data cannot cross employee identities',async t=>{
  responses(t,[{files:[employee]}],withAttendance(employeeRows(),[['另一位員工','21','19','1','0']]));
  await assert.rejects(loadReport('test-only',config),{code:'format'});
});

test('registered leave uses only the verified personal file and keeps each case and its daily details',async t=>{
  const {name,month,register}=leaveFixture();
  const account={...employee,name};
  const requests=responses(t,[{files:[account]}],month,null,register);
  const result=await loadReport('test-only',config);
  assert.equal(result.leaveRegisterStatus,'ready');
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].leaveRegister.annual.remaining,5);
  const records=result.rows[0].leaveRegister.records;
  assert.equal(records.find(row=>row.kind==='案件').remaining,12);
  assert.deepEqual(records.filter(row=>row.kind==='登錄').map(row=>row.minutes),[480,480]);
  assert.ok(requests.slice(1).every(url=>url.pathname.includes('/employee-fixture/values/')));
});

test('monthly history preserves fractions, zero and unknown',async t=>{
  const f=leaveFixture();responses(t,[{files:[{...employee,name:f.name}]}],f.month,null,f.register,f.history);
  f.history.push(['小禾','2026/11','登錄','其他假期','','2026/11/03','240','已登錄（可抵扣）']);
  const r=await loadReport('test-only',config);
  assert.equal(r.historyStatus,'ready');
  const [nov,apr]=r.rows[0].monthlyHistory;
  assert.ok(nov.entries.some(e=>e.category==='其他假期' && e.confirmedOther && e.minutes===240));
  assert.deepEqual([nov.days.特休,nov.days.病假,apr.days.病假,apr.entries[0].minutes],[1.5,0,null,240]);
});
for(const problem of ['foreign','duplicate','revoked']) test('monthly history rejects '+problem,async t=>{
  const f=leaveFixture();
  const history=problem==='revoked'?{status:403}:[...f.history,problem==='foreign'?['別人','2026/11','月結','病假','1']:f.history[1]];
  responses(t,[{files:[{...employee,name:f.name}]}],f.month,null,f.register,history);
  if(problem==='revoked') return assert.rejects(loadReport('test-only',config),{code:'forbidden'});
  const r=await loadReport('test-only',config);assert.equal(r.historyStatus,'invalid');assert.equal(r.rows[0].monthlyHistory,undefined);
});

test('month-specific agreement is private to its employee and is never treated as leave taken',async t=>{
  const f=leaveFixture('admin');
  f.history.push(['小禾','2026/11','約定工時','特休','','2026/03/12','240','已核對'],
    ['小晴','2026/11','約定工時','特休','','','','待填約定工時']);
  responses(t,[{files:[administrator]}],f.month,null,f.register,f.history);
  const report=await loadReport('test-only',config);
  assert.equal(report.historyStatus,'ready');
  const [first,second]=report.rows.map(row=>row.monthlyHistory.find(entry=>entry.month==='2026/11'));
  assert.deepEqual([first.contractMinutes,second.contractMinutes],[240,null]);
  assert.equal(first.entries.length,1);
});

for (const [label,start,minutes,status,duplicate] of [
  ['missing date','','240','已核對'],['out of period','2026/12/01','240','已核對'],
  ['missing positive minutes','2026/03/12','0','已核對'],['unconfirmed value','','480','待填約定工時'],
  ['duplicate month','2026/03/12','240','已核對',true],
]) test('invalid employee agreement: '+label,async t=>{
  const f=leaveFixture();
  const agreement=['小禾','2026/11','約定工時','特休','',start,minutes,status];
  f.history.push(agreement);
  if (duplicate) f.history.push(agreement);
  responses(t,[{files:[{...employee,name:f.name}]}],f.month,null,f.register,f.history);
  const report=await loadReport('test-only',config);
  assert.equal(report.historyStatus,'invalid');
  assert.equal(report.rows[0].monthlyHistory,undefined);
});

test('overview keys all leave and minutes by the verified monthly subjects',async t=>{
  const {month,register}=leaveFixture('admin');
  register.reverse(); register.unshift(register.pop());
  responses(t,[{files:[administrator]}],month,null,register);
  const report=await loadReport('test-only',config);
  assert.equal(report.leaveRegisterStatus,'ready');
  assert.deepEqual(report.rows.map(row=>row.leaveRegister.annual.remaining),[5,7]);
  assert.deepEqual(report.rows[1].leaveRegister.records.map(row=>row.category),['產假']);
});

test('pending entries preserve unknown values, raw legacy label, known zero minutes and negative annual balance',async t=>{
  const {name,month,register}=leaveFixture();
  register[1].splice(6,3,'5.5','5','-0.5');
  register.push(['小禾','案件','喪假','C-0003','','','','3','','','待核對：資料不完整','2026/11/30'],
    ['小禾','登錄','公喪假','','2026/11/01','2026/11/01','','','','0','待核對：舊有名目','2026/11/30'],
    ['小禾','留停','育嬰留職停薪','','2026/01/01','','','','','','進行中','2026/11/30']);
  responses(t,[{files:[{...employee,name}]}],month,null,register);
  const {rows:[row]}=await loadReport('test-only',config);
  assert.equal(row.leaveRegister.annual.remaining,-0.5);
  const pending=row.leaveRegister.records.find(item=>item.id==='C-0003');
  assert.deepEqual([pending.used,pending.entitlement,pending.remaining,pending.status],[null,3,null,'待核對']);
  assert.equal(row.leaveRegister.records.find(item=>item.category==='公喪假').minutes,0);
  assert.equal(row.leaveRegister.records.find(item=>item.kind==='留停').end,'');
});

test('one pending employee may lack a settlement date without affecting other verified employees',async t=>{
  const {month,register}=leaveFixture('admin');
  const sheet=register.filter(row=>row[0]!=='小晴');
  sheet.push(['小晴','特休','特休','','','','','','','','待核對：結算日期或姓名']);
  sheet.push(['小禾','登錄','公喪假','','2026/11/02','2026/11/02','','','','0.016667','僅登錄','2026/11/30']);
  sheet.push(['小禾','留停','育嬰留職停薪','','2026/11/05','','','','','','待核對：留停期間','2026/11/30']);
  responses(t,[{files:[administrator]}],month,null,sheet);
  const result=await loadReport('test-only',config);
  assert.equal(result.leaveRegisterStatus,'ready');
  assert.equal(result.rows[1].leaveRegister.annual.asOf,'');
  assert.equal(result.rows[1].leaveRegister.annual.remaining,null);
  assert.equal(result.rows[0].leaveRegister.records.find(row=>row.category==='公喪假').minutes,0.016667);
  assert.equal(result.rows[0].leaveRegister.records.find(row=>row.kind==='留停').end,'');
});

for (const [description,mutate] of [
  ['a later foreign employee', reg => reg.push([...reg[2]].map((v,i) => i === 0 ? '額外合成帳號' : v))],
  ['a duplicate annual row', reg => reg.push(reg[1])],
  ['an unexpected header', reg => {reg[0][3]='明細備註';}],
  ['an unexpected record type', reg => {reg[3][1]='未知';}],
  ['free text outside the published category names', reg => {reg[3][2]='測試備註';}],
  ['unknown status text', reg => {reg[3][10]='私人備註示例';}],
  ['invalid date', reg => {reg[3][4]='2026/02/30';}],
  ['empty annual row', reg => {reg.splice(1,1);}],
  ['unreconciled case with an authoritative remaining balance', reg => {reg[2][10]='待核對';}],
  ['free text in a number column', reg => {reg[3][9]='問管理者';}],
]) test('supplement excluded atomically for '+description,async t=>{
  const {name,month,register}=leaveFixture();
  mutate(register);
  responses(t,[{files:[{...employee,name}]}],month,null,register);
  const result=await loadReport('test-only',config);
  assert.equal(result.leaveRegisterStatus,'invalid');
  assert.equal(result.rows[0].leaveRegister,undefined);
  assert.ok(result.rows[0].leave);
  assert.equal(result.rows[0].actual,8);
});

for (const [description,response,state] of [
  ['missing tab',{status:400,body:{error:{status:'INVALID_ARGUMENT',message:"Unable to parse range: '假別明細'!A1:L"}}},'missing'],
  ['empty sheet',[],'missing'], ['header without records',[registerColumns],'missing'],
  ['temporary server failure',{status:503},'unavailable'],
]) test('legacy report remains available for '+description,async t=>{
  const {month,name}=leaveFixture();
  responses(t,[{files:[{...employee,name}]}],month,null,response);
  const result=await loadReport('test-only',config);
  assert.equal(result.leaveRegisterStatus,state);
  assert.equal(result.rows[0].leaveRegister,undefined);
  assert.equal(result.rows[0].leave.remaining,2400);
});
for (const [status,code] of [[401,'auth'],[403,'forbidden'],[404,'unavailable']]) {
  test('revoked access during supplement read rejects the entire report ('+status+')',async t=>{
    const {month,name}=leaveFixture();
    responses(t,[{files:[{...employee,name}]}],month,null,{status});
    await assert.rejects(loadReport('test-only',config),{code});
  });
}
test('verified overview owner reads the admin view exclusively',async t=>{
  const requests=responses(t,[{files:[{...employee,ownedByMe:true},administrator]}],adminRows());
  const report=await loadReport('test-only',config);
  assert.equal(report.role,'admin');
  assert.equal(requests.length,5);
  assert.equal(report.rows.length,1);
});

const sharedOverview = {...administrator, ownedByMe:false};
test('the pinned reader can open the pinned overview with no ACL fields from Drive', async t => {
  const requests = responses(t, [{files:[sharedOverview]}], adminRows(), 'test-overview-reader');
  const report = await loadReport('test-only',config);
  assert.equal(report.role, 'admin');
  assert.equal(requests.length, 6);
  assert.ok(requests[2].pathname.includes('/overview-fixture/'));
});

for (const [label, candidate, viewer] of [
  ['group access does not identify the designated overview reader', sharedOverview, 'test-group-member'],
  ['an unpinned direct reader with an otherwise matching ACL cannot open the overview',
    {...sharedOverview, permissionIds:['test-issuer','test-extra']}, 'test-extra'],
  ['a delegated reader still needs the pinned overview ID', {...sharedOverview,id:'copy-fixture'}, null],
]) test(label, async t => {
  const requests = responses(t, [{files:[candidate]}], null, viewer);
  await assert.rejects(loadReport('test-only',config), {code:'forbidden'});
  assert.ok(requests.every(url => url.hostname === 'www.googleapis.com'));
});

test('the configured reader still needs the independently verified issuer', async t => {
  const candidate = {...sharedOverview, owners:[{permissionId:'untrusted'}]};
  const requests = responses(t, [{files:[candidate]}]);
  await assert.rejects(loadReport('test-only',config), {code:'unavailable'});
  assert.equal(requests.length, 1);
});

test('an unconfigured reader cannot use an accessible overview', async t => {
  const requests = responses(t, [{files:[sharedOverview]}]);
  await assert.rejects(loadReport('test-only',{...config, adminReaderFingerprint:undefined}), {code:'forbidden'});
  assert.equal(requests.length, 1);
});

test('an employee who can also see the overview cannot escalate to it', async t => {
  const requests = responses(t, [{files:[employee, sharedOverview]}], null, 'test-employee');
  await assert.rejects(loadReport('test-only',config), {code:'forbidden'});
  assert.ok(requests.every(url => url.hostname === 'www.googleapis.com'));
});

test('annual leave is keyed by name and stays separate from weekly hours',async t=>{
  const second = '第二測試帳號';
  const month = [...adminRows(),[second,...data.slice(1)]];
  const sheet = withLeave(weeklySheet(month,[weekFields,firstWeek]),
    [[second,'2026/01/31','','0','0','0',''],exampleLeave]);
  responses(t,[{files:[administrator]}],sheet);
  const {rows} = await loadReport('test-only',config);
  assert.deepEqual(rows[0].leave,{asOf:'2026/01/31',start:'2025/05/01',expires:'2026/04/30',entitlement:3330,used:1380,remaining:1950});
  assert.equal(rows[0].weeks.length,1);
  assert.deepEqual(rows[1].leave,{asOf:'2026/01/31',start:'',expires:'',entitlement:0,used:0,remaining:0});
});

for (const [label,values,expected] of [
  ['missing work agreement',['待填約定工時','0','待填約定工時'],['待填約定工時',0,'待填約定工時']],
  ['unreconciled leave month',['480','待核對月結','待核對月結'],[480,'待核對月結','待核對月結']],
  ['overdrawn balance',['480','510','-30'],[480,510,-30]],
  ['unusable values',['','-15','#N/A'],['待核對','待核對','待核對']],
]) test(label,async t=>{
  const leave = [...exampleLeave]; leave.splice(3,3,...values);
  responses(t,[{files:[employee]}],withLeave(employeeRows(),[leave]));
  const {rows:[{leave:actual}]} = await loadReport('test-only',config);
  assert.deepEqual([actual.entitlement,actual.used,actual.remaining],expected);
});

for (const [label,entries] of [
  ['foreign annual leave in a personal file',[[ '其他測試帳號',...exampleLeave.slice(1) ]]],
  ['duplicate annual leave for a person',[exampleLeave,exampleLeave]],
]) test(label,async t=>{
  responses(t,[{files:[employee]}],withLeave(employeeRows(),entries));
  await assert.rejects(loadReport('test-only',config),{code:'format'});
});
for(const [label, files, error] of [
  ['unrecognized owner',[{...employee,owners:[{permissionId:'untrusted'}]}],'unavailable'],
  ['missing owner', [{...employee,owners:[]}], 'unavailable'],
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

test('weekly report shares the monthly Sheets read, sorts weeks and preserves unknown values', async t => {
  const monthly = employeeRows();
  monthly.find(row=>row[0]==='實際－應上 h')[1]='-0.50';
  const requests = responses(t, [{files:[employee]}], weeklySheet(monthly, [weekFields,nextWeek,firstWeek]));
  const {rows} = await loadReport('test-only', config);
  assert.equal(requests.length,5);
  assert.equal(rows[0].difference,-0.5);
  assert.deepEqual(rows[0].weeks, [
    {week:1,start:'2026/01/01',end:'2026/01/04',scheduled:8,actual:null,premium:0,totalSeconds:null,difference:null,hoursUnderReview:true,status:'待核對',gap:null},
    {week:2,start:'2026/01/05',end:'2026/01/11',scheduled:4,actual:3.5,premium:'待核對',totalSeconds:null,difference:-0.5,hoursUnderReview:false,status:'已核對',gap:{hours:0.5,seconds:1800,estimated:false}},
  ]);
});

for (const role of ['employee', 'admin']) {
  test(role + ' reports without review-day fields use the verified monthly and weekly statuses', async t => {
    const subject = role === 'employee' ? employee : administrator;
    const monthly = role === 'employee'
      ? employeeRows().filter(row => row[0] !== '待核天數')
      : adminRows().map((row, i) => i < 4 ? row : row.filter((_, col) => col !== fields.indexOf('待核天數')));
    const weekly = [weekFields,firstWeek,nextWeek].map(row => row.filter((_, col) => col !== weekFields.indexOf('待核天數')));
    responses(t,[{files:[subject]}],weeklySheet(monthly,weekly));
    const {rows:[row]} = await loadReport('test-only',config);
    assert.equal(row.hoursUnderReview,true);
    assert.deepEqual(row.weeks.map(week => week.hoursUnderReview),[true,false]);
    assert.equal(row.weeks[1].gap.estimated,false);
  });
}

for (const [count, expected] of [[0,false],[1,true],[null,true],['',true]]) {
  test('missing schedule with review metadata ' + JSON.stringify(count), async t => {
    const month = monthlyComponents(1,0,1);
    month.find(row => row[0] === '核對狀態')[1] = '待核對：缺班表';
    const index = month.findIndex(row => row[0] === '待核天數');
    const week = weekComponents(firstWeek,3600,0);
    week[9] = '待核對：缺班表';
    const headers = [...weekFields];
    if (count === null) {
      month.splice(index,1);
      week.splice(8,1);
      headers.splice(8,1);
    } else {
      month[index][1] = count;
      week[8] = count;
    }
    responses(t,[{files:[employee]}],weeklySheet(month,[headers,week]));
    const {rows:[row]} = await loadReport('test-only',config);
    assert.equal(row.hoursUnderReview,expected);
    assert.equal(row.weeks[0].hoursUnderReview,expected);
    assert.equal(row.weeks[0].gap,null);
  });
}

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

function monthlyComponents(actual, premium, total) {
  const sheet = employeeRows();
  for (const [header,value] of [['實際打卡 h',actual],['加班加成 h',premium],['含加成 h',total]]) {
    sheet.find(row=>row[0]===header)[1]=value;
  }
  return sheet;
}
function weekComponents(week, workSeconds, premiumSeconds) {
  const sheetRow = [...week];
  sheetRow[5] = (workSeconds / 3600).toFixed(9);
  sheetRow[6] = (premiumSeconds / 3600).toFixed(9);
  return sheetRow;
}

test('exact totals carry past an hour and retain seconds lost in the rounded monthly display', async t => {
  const first = weekComponents(firstWeek,3599,2);
  const second = weekComponents(nextWeek,15,15);
  first[4] = '';
  first[9] = '待核對：缺班表';
  responses(t,[{files:[employee]}],weeklySheet(monthlyComponents('1.00','0.00','1.01'),[weekFields,first,second]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.deepEqual(row.weeks.map(w=>w.totalSeconds),[3601,30]);
  assert.equal(row.totalSeconds,3631);
  assert.equal(row.totalHours,1.01);
});

test('complete weeks of confirmed zero still produce an exact monthly zero', async t => {
  responses(t,[{files:[employee]}],weeklySheet(monthlyComponents(0,0,0),
    [weekFields,weekComponents(firstWeek,0,0),weekComponents(nextWeek,0,0)]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.equal(row.totalHours,0);
  assert.equal(row.totalSeconds,0);
  assert.deepEqual(row.weeks.map(w=>w.totalSeconds),[0,0]);
});

const completeFirst = weekComponents(firstWeek,3600,0);
const completeSecond = weekComponents(nextWeek,3600,0);
for (const [scenario,monthly,weekly,approx] of [
  ['legacy file with no weekly detail', [2,0,2], null, 2],
  ['weekly coverage ends early', [2,0,2], [completeFirst], 2],
  ['weekly coverage starts late', [2,0,2], [replace(completeFirst,2,'2026/01/02'),completeSecond], 2],
  ['weekly coverage skips one date', [2,0,2], [completeFirst,replace(completeSecond,2,'2026/01/06')], 2],
  ['one weekly component is missing', [2,0,2], [completeFirst,replace(completeSecond,6,'')], 2],
  ['source F disagrees with weekly total', [2,0,2.25], [completeFirst,completeSecond], 2.25],
  ['monthly components disagree even when their total matches', [1,1,2], [completeFirst,completeSecond], 2],
  ['source F is empty', [2,0,''], [completeFirst,completeSecond], null],
  ['source F is pending', [2,0,'待核對'], [completeFirst,completeSecond], null],
  ['monthly actual is empty', ['',0,2], [completeFirst,completeSecond], null],
  ['monthly premium is pending', [2,'待核對',2], [completeFirst,completeSecond], null],
]) {
  test(scenario+' preserves precision status', async t => {
    const source = monthlyComponents(...monthly);
    responses(t,[{files:[employee]}],weekly ? weeklySheet(source,[weekFields,...weekly]) : source);
    const {rows:[row]} = await loadReport('test-only',config);
    assert.equal(row.totalSeconds,null);
    assert.equal(row.totalHours,approx);
  });
}

test('older file with no total column still returns the rest of the month', async t => {
  const sheet = monthlyComponents(2,0,2).filter(row=>row[0]!=='含加成 h');
  responses(t,[{files:[employee]}],sheet);
  const {rows:[row]} = await loadReport('test-only',config);
  assert.equal(row.actual,2);
  assert.equal(row.totalHours,null);
  assert.equal(row.totalSeconds,null);
});

test('month shortfall nets the whole period; neither premium nor weekly deficits are added', async t => {
  const month = monthlyComponents('7.75','2.00','9.75');
  const weeks = [
    [data[0],1,'2026/01/01','2026/01/04',4,4.25,0,.25,0,'實際高於排班'],
    [data[0],2,'2026/01/05','2026/01/11',4,3.5,2,'',1,'待核對：打卡或假別'],
  ];
  responses(t,[{files:[employee]}],weeklySheet(month,[weekFields,...weeks]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.deepEqual(row.gap,{hours:.25,seconds:900,estimated:true});
  assert.deepEqual(row.weeks.map(w=>w.gap),[
    {hours:0,seconds:0,estimated:false},
    {hours:.5,seconds:1800,estimated:true},
  ]);
  assert.equal(row.totalSeconds,9.75 * 3600);
});

test('monthly rounded gap stays approximate when weekly dates are incomplete', async t => {
  const source = monthlyComponents('7.75',2,9.75);
  const wk = [data[0],1,'2026/01/01','2026/01/04',8,7.75,2,'',1,'待核對'];
  responses(t,[{files:[employee]}],weeklySheet(source,[weekFields,wk]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.deepEqual(row.gap,{hours:.25,seconds:null,estimated:true});
  assert.deepEqual(row.weeks[0].gap,{hours:.25,seconds:900,estimated:true});
});

test('trusted overview exposes per-person known, missing and rounded gaps', async t => {
  const people = [
    ['測試甲','月薪',8,9,2,11,1,0,'實際高於排班'],
    ['測試乙','月薪',8,'',2,'','',1,'待核對：打卡或假別'],
    ['測試丙','月薪',8,7,0,7,-1,0,'實際低於排班'],
    ['測試丁','月薪',8,6,0,6,'','', '待核對：個人頁未載入完整日期'],
    ['測試戊','月薪',8,8,0,8,0,0,'相符'],
  ];
  const requests = responses(t,[{files:[administrator]}],[...metaRows(administrator.name),fields,...people]);
  const {rows} = await loadReport('test-only',config);
  assert.equal(requests.length,5);
  assert.ok(requests[1].pathname.includes('overview-fixture'));
  assert.deepEqual(rows.map(row=>row.gap),[
    {hours:0,seconds:0,estimated:false}, null, {hours:1,seconds:null,estimated:false},
    null, {hours:0,seconds:null,estimated:false},
  ]);
});

test('complete weekly input preserves a one-second monthly deficit hidden by source rounding', async t => {
  const month = monthlyComponents('8.00','0.00','8.00');
  month.find(row=>row[0]==='待核天數')[1]=0;
  month.find(row=>row[0]==='核對狀態')[1]='實際低於排班';
  const weeks = [
    [data[0],1,'2026/01/01','2026/01/04',4,4,0,0,0,'相符'],
    [data[0],2,'2026/01/05','2026/01/11',4,(4 - 1/3600).toFixed(9),0,(-1/3600).toFixed(9),0,'實際低於排班'],
  ];
  responses(t,[{files:[employee]}],weeklySheet(month,[weekFields,...weeks]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.deepEqual(row.gap,{hours:1/3600,seconds:1,estimated:false});
  assert.equal(row.weeks[1].gap.seconds,1);
});

const preciseHeader = '打卡＋加成合計（時:分:秒）';
test('monthly source duration takes precedence over weekly rounding even in a pending report', async t => {
  const monthly = [...monthlyComponents(2,0,2),[preciseHeader,'2:00:01']];
  responses(t,[{files:[employee]}],weeklySheet(monthly,[weekFields,completeFirst,completeSecond]));
  const {rows:[row]} = await loadReport('test-only',config);
  assert.equal(row.hoursUnderReview,true);
  assert.equal(row.totalSeconds,7201);
  assert.deepEqual(row.weeks.map(w=>w.totalSeconds),[3600,3600]);
});

test('admin column K preserves an extended-hour duration and a separate confirmed zero', async t => {
  const rows = [
    ['測試成員甲','月薪',150,150,3.11,153.11,0,0,'相符','', '153:06:33'],
    ['測試成員乙','月薪',0,0,0,0,0,0,'相符','', '0:00:00'],
  ];
  const sheet = [...metaRows(administrator.name),[...fields,preciseHeader],...rows];
  responses(t,[{files:[administrator]}],sheet);
  const result = await loadReport('test-only',config);
  assert.deepEqual(result.rows.map(r=>r.totalSeconds),[551193,0]);
});

for (const [description,source,actual,premium,total] of [
  ['blank','',2,0,2],
  ['malformed','2:60:00',2,0,2],
  ['disagrees with the displayed total','3:00:00',2,0,2],
  ['monthly actual is missing','2:00:00','',0,2],
  ['monthly premium is missing','2:00:00',2,'',2],
  ['monthly F is missing','2:00:00',2,0,''],
]) {
  test('explicit precision field stays unknown when '+description, async t => {
    const monthly = [...monthlyComponents(actual,premium,total),[preciseHeader,source]];
    responses(t,[{files:[employee]}],weeklySheet(monthly,[weekFields,completeFirst,completeSecond]));
    const {rows:[row]} = await loadReport('test-only',config);
    assert.equal(row.totalSeconds,null);
    assert.equal(row.totalHours,actual==='' || premium==='' || total==='' ? null : total);
  });
}


const dailyHeaders = ['姓名','日期','出勤項目','早診上班','早診下班','午診上班','午診下班','晚診上班','晚診下班','總時數','加成給付時數','假別時數'];
function dailyFixture() {
  return [
    ['核對期間','2026/01/01 ～ 2026/01/04','對應報表更新','2026/01/04 19:00'], dailyHeaders,
    [data[0],'2026/01/01','休','07:50','12:20','','','','','4小時30分','3小時51分18秒',''],
    [data[0],'2026/01/02','出','08:00'],
    [data[0],'2026/01/03','特休','','','','','','','0小時0分','','8小時'],
    [data[0],'2026/01/04','例'],
  ];
}
for (const variant of ['valid','foreign','duplicate','incomplete','stale','out-of-period']) {
  test('daily attendance from the authorized report: ' + variant, async t => {
    const fixture = dailyFixture();
    if (variant === 'foreign') fixture[2][0] = '其他員工';
    if (variant === 'duplicate') fixture[3][1] = fixture[2][1];
    if (variant === 'incomplete') fixture.pop();
    if (variant === 'stale') fixture[0][3] = '2026/01/03 19:00';
    if (variant === 'out-of-period') fixture[5][1] = '2026/01/05';
    responses(t,[{files:[employee]}],employeeRows(),null,[],[],fixture);
    const report = await loadReport('test-only',config);
    const days = report.rows[0].dailyAttendance;
    if (variant === 'valid') {
      assert.equal(days.length,4);
      assert.deepEqual(days[1].shifts[0],['08:00','']);
      assert.equal(days[0].premium,'3小時51分18秒');
      assert.equal(days[2].leave,'8小時');
      assert.equal(days[2].hours,'0小時0分');
    } else {
      assert.equal(days,undefined);
      assert.equal(report.dailyStatus,variant === 'incomplete' ? 'incomplete' : variant === 'stale' ? 'stale' : 'invalid');
    }
  });
}

function completeDays() {
  const source=dailyFixture();
  source[2]=[data[0],'2026/01/01','出','08:00','12:00','','','','','4:00:00','0:30:00'];
  source[3]=[data[0],'2026/01/02','出','08:00','12:00','','','','','4小時'];
  return source;
}
function completeMonthly() {
  const rows=employeeRows();
  ['測試帳號','月薪','8.00','8.00','0.50','8.50','0','0','相符',''].forEach((v,i)=>{rows[5+i][1]=v});
  return rows;
}
for(const [label,change,expected] of [
  ['正常混合格式',()=>{},'ready'],
  ['缺少其中一天',r=>r.pop(),'incomplete'],
  ['上下班相同',r=>r[2][4]='08:00','review'],
  ['下班早於上班',r=>r[2][4]='07:59','review'],
  ['診次重疊',r=>{r[2][5]='11:00';r[2][6]='12:00'},'review'],
  ['時刻無效',r=>r[2][3]='25:70','review'],
  ['總長和打卡不符',r=>r[3][9]='4小時1分','review'],
  ['加成數值無效',r=>r[2][10]='#REF!','review'],
  ['假別時分超界',r=>r[4][11]='1小時60分','review'],
  ['假別合計超過一天',r=>r[4][11]='16小時，12小時','review'],
  ['假別長度無效',r=>r[4][11]='負8小時','review'],
  ['加成與月報不符',r=>r[2][10]='0:29:00','review'],
  ['打卡與月報不符',r=>{r[3][4]='11:30';r[3][9]='3:30:00'},'review'],
]) {
  test('每日明細驗算 '+label,async t=>{
    const entries=completeDays();change(entries);
    responses(t,[{files:[employee]}],completeMonthly(),null,[],[],entries);
    const report=await loadReport('test-only',config);
    const person=report.rows[0];
    assert.equal(report.dailyStatus,expected);
    if(expected==='review'){
      assert.ok(person.dailyNotice||person.dailyAttendance.some(d=>d.review));
      assert.equal(person.hoursUnderReview,true);
      assert.equal(person.gap,null);
    }else if(expected==='ready'){
      assert.equal(person.hoursUnderReview,false);
      assert.equal(person.dailyAttendance.length,4);
    }
  });
}
test('單人異常不遮蔽總覽中其他已核對的逐日資料',async t=>{
 const other='另一測試員',mine=completeMonthly().slice(5).map(r=>r[1]);
 const month=[...metaRows(administrator.name),fields,mine,[other,...mine.slice(1)]];
 const entries=completeDays();
 entries.push(...entries.slice(2).map(row=>[other,...row.slice(1)]));
 entries[2][4]='08:00';
 responses(t,[{files:[administrator]}],month,null,[],[],entries);
 const report=await loadReport('test-only',config);
 assert.equal(report.dailyStatus,'review');
 assert.match(report.rows[0].dailyAttendance[0].review,/時間/);
 assert.equal(report.rows[1].hoursUnderReview,false);
 assert.equal(report.rows[1].dailyAttendance.length,4);
});
