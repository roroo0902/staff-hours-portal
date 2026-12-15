import assert from 'node:assert/strict';
import test from 'node:test';
import { reportWeeks, withMonthlyLeave } from '../hours-dashboard.mjs';
import { annualBalanceDays } from '../leave-categories.mjs';

const entry = (week, start, end) => ({ week, start, end });
const report = (period, ...lists) => ({ period, rows: lists.map(weeks => ({ weeks })) });

test('a Sunday month start forms a one-day first week and includes the final partial week', () => {
  const data = report('2026/11/01 ～ 2026/11/01', [entry(1, '2026/11/01', '2026/11/01')]);
  const weeks = reportWeeks(data);
  assert.equal(weeks.length, 6);
  assert.equal(weeks[1].start, '2026/11/02');
  assert.ok(weeks.slice(1).every(week => week.future));
  assert.equal(weeks.at(-1).end, '2026/11/30');
});

test('missing elapsed rows remain distinct from future weeks and respect a midweek cutoff', () => {
  const weeks = reportWeeks(report('2026/12/01 ～ 2026/12/17', [entry(1, '2026/12/01', '2026/12/06')]));
  assert.equal(weeks[1].missing, true);
  assert.equal(weeks[2].end, '2026/12/17');
  assert.equal(weeks[2].future, false);
  assert.equal(weeks[3].future, true);
});

test('legacy reports with no weekly table or a different calendar do not acquire invented weeks', () => {
  assert.deepEqual(reportWeeks(report('2026/12/01 ～ 2026/12/20', [])), []);
  const uncommon = reportWeeks(report('2026/12/01 ～ 2026/12/20', [entry(1, '2026/12/01', '2026/12/07')]));
  assert.deepEqual(uncommon, [{number:1, start:'2026/12/01', end:'2026/12/07'}]);
});

test('conflicting dates for the same week across employees are rejected', () => {
  const data = report('2026/12/01 ～ 2026/12/20',
    [entry(1, '2026/12/01', '2026/12/06')], [entry(1, '2026/12/01', '2026/12/05')]);
  assert.throws(() => reportWeeks(data), /REPORT_FORMAT/);
});

const gapRow = {gap:{hours:10,seconds:36000,estimated:false}};
const period = '2026/11/01 ～ 2026/11/22';

test('單邊缺卡留在週次及逐日定位，月摘要仍保留未知的缺口', () => {
  const missing = {date:'2026/11/02', shifts:[['08:00','']], review:'上下班打卡不完整'};
  const row = {gap:null, dailyAttendance:[missing], weeks:[{start:'2026/11/02', end:'2026/11/08', gap:null}]};
  const output = withMonthlyLeave(row, period);
  assert.equal(output.monthlyReview,'');
  assert.equal(output.gap,null);
  assert.equal(output.weeks[0].reviewReason,'11/02 上下班打卡不完整。');
  assert.equal(output.dailyAttendance[0].review,missing.review);
});

test('月摘要略過單邊缺卡後仍提示真正的打卡錯誤與加總異常', () => {
  const missing = {date:'2026/11/02', shifts:[['','12:00']], review:'上下班打卡不完整'};
  const invalid = {date:'2026/11/03', shifts:[['18:30','18:30']], review:'上下班時間異常'};
  const row = {gap:null, dailyAttendance:[missing,invalid]};
  assert.equal(withMonthlyLeave(row,period).monthlyReview,'11/03 上下班時間異常');
  const mismatch = {gap:null, dailyNotice:'逐日打卡加總與月報不符'};
  assert.equal(withMonthlyLeave(mismatch,period).monthlyReview,mismatch.dailyNotice);
});
const leave = (date, minutes, category = '特休', status = '已登錄') => ({date, minutes, category, status});
const history = (entries, days = {特休:0}) => [{month:'2026/11', days, entries}];

test('a pending report or a single-sided shift suppresses only its own weekly difference and gaps', () => {
  const weeks = [['01','01'],['02','08'],['09','15']].map(([start,end], index) => ({
    week:index + 1, start:'2026/11/' + start, end:'2026/11/' + end,
    status:index === 0 ? '待核對：打卡或假別' : '已核對', actual:8, scheduled:8,
    totalSeconds:28800, difference:0, gap:{hours:0, seconds:0, estimated:false}
  }));
  const dailyAttendance = [{date:'2026/11/08',shifts:[['08:00','12:00'],['','16:00']]}];
  const result = withMonthlyLeave({...gapRow, weeks, dailyAttendance},period);
  for (const week of result.weeks.slice(0,2)) {
    assert.equal(week.totalSeconds,28800);
    assert.deepEqual([week.difference,week.gap,week.leaveGap],[null,null,null]);
  }
  assert.equal(result.weeks[2].difference,0);
  assert.equal(result.weeks[2].leaveGap.seconds,0);
});

test('only dated, confirmed leave credits the weekly balance, preserving the raw gap', () => {
  const week = {week:2,start:'2026/11/02',end:'2026/11/08',gap:gapRow.gap,status:'已核對'};
  const adjust = (entries, days) => withMonthlyLeave({...gapRow,weeks:[week],monthlyHistory:history(entries, days)},period).weeks[0];
  const settled = adjust([leave('2026/11/03',120,'公喪假','待核對：假別細分')]);
  assert.equal(settled.gap.seconds,36000);
  assert.equal(settled.leaveGap.seconds,28800);
  assert.equal(adjust([{...leave('2026/11/03',120),end:'2026/11/04'}]).leaveGap,null);
  assert.equal(adjust([leave('2026/11/03',null)]).leaveGap,null);
  assert.equal(adjust([], {特休:1}).leaveGap,null);
  assert.equal(adjust([leave('2026/11/09',null)]).leaveGap.seconds,36000);
});

test('dated statutory leave credits hours once up to the gap while period-only cases do not count', () => {
  const entries = [leave('2026/11/02',480,'公喪假'),leave('2026/11/03',480,'公喪假'),leave('2026/11/04',480,'公喪假'),
    {...leave('2026/11/06',60,'其他假期'),confirmedOther:true}];
  const result = withMonthlyLeave({gap:{hours:998/60, seconds:59880, estimated:false},monthlyHistory:history(entries)},period);
  assert.equal(result.gap.seconds,0);
  assert.equal(result.appliedLeaveSeconds,59880);
  assert.equal(result.leaveSeconds,25*3600);
  assert.equal(result.leaveIncomplete,false);
  const register = {annual:{asOf:'2026/11/30'},records:[
    {kind:'留停',category:'育嬰留職停薪',start:'2026/11/01',end:'2026/11/30'},
    {kind:'案件',category:'婚假',start:'2026/11/01',end:'2026/11/30'},
    {kind:'登錄',category:'家庭照顧假',start:'2026/11/05',end:'2026/11/05',minutes:120,status:'僅登錄'}]};
  assert.equal(withMonthlyLeave({...gapRow,leaveRegister:register},period).appliedLeaveSeconds,7200);
});

test('monthly gap credits dated annual leave once, through the report cutoff, retaining seconds', () => {
  const entries = [leave('2026/11/01', 60), leave('2026/11/22', 90.5), leave('2026/11/23',480),
    leave('2026/11/21',90,'病假'), leave('2026/10/31',240)];
  const row = {...gapRow, monthlyHistory:history(entries), leaveRegister:{annual:{asOf:'2026/11/30'},
    records:[{kind:'登錄', category:'特休', start:'2026/11/01', minutes:60,status:'僅登錄'}]}};
  const adjusted = withMonthlyLeave(row, period);
  assert.equal(adjusted.leaveSeconds, 14430);
  assert.equal(adjusted.gap.seconds, 21570);
  assert.equal(adjusted.gap.estimated, false);
  assert.equal(row.gap.seconds, 36000);
});

test('monthly leave totals without positive dated records keep the adjusted gap pending', () => {
  for (const entries of [[], [leave('2026/11/11',0)], [leave('2026/11/11',480,'病假')]]) {
    const result = withMonthlyLeave({...gapRow, monthlyHistory:history(entries, {特休:1})}, period);
    assert.equal(result.leaveIncomplete,true);
    assert.equal(result.gap,null);
    assert.deepEqual(result.preLeaveGap,gapRow.gap);
  }
});

test('an unresolved entry keeps the adjusted gap pending even when the confirmed annual minutes match the summary', () => {
  for (const entry of [leave('2026/11/12',480,'特休','待核對'), leave('2026/11/12',null,'假別待核'),
    leave('2026/11/12',60,'其他假期')]) {
    const result = withMonthlyLeave({...gapRow, monthlyHistory:history([leave('2026/11/11',240), entry], {特休:0.5})}, period);
    assert.equal(result.leaveIncomplete,true);
    assert.equal(result.gap,null);
    assert.deepEqual(result.preLeaveGap,gapRow.gap);
  }
});

test('a partial set of confirmed entries leaves the monthly adjusted gap pending without suppressing known weekly results', () => {
  const week = {week:3,start:'2026/11/09',end:'2026/11/15',gap:gapRow.gap,status:'已核對'};
  const result = withMonthlyLeave({...gapRow, weeks:[week], monthlyHistory:history([leave('2026/11/11',480)], {特休:2})}, period);
  assert.equal(result.leaveIncomplete,true);
  assert.equal(result.gap,null);
  assert.equal(result.weeks[0].gap.seconds,36000);
  assert.equal(result.weeks[0].leaveGap.seconds,7200);
});

test('confirmed records after the cutoff can reconcile the monthly rollup without reducing the current gap', () => {
  const fullMonthEntries = [leave('2026/11/18',240), leave('2026/11/25',480)];
  const adjusted = withMonthlyLeave({...gapRow, monthlyHistory:history(fullMonthEntries, {特休:1.5})}, period);
  assert.equal(adjusted.leaveIncomplete,false);
  assert.equal(adjusted.gap.seconds,21600);
  const futureOnly = withMonthlyLeave({...gapRow, monthlyHistory:history(fullMonthEntries.slice(1), {特休:1})}, period);
  assert.equal(futureOnly.gap.seconds,36000);
});

test('past entitlement snapshots cannot substitute for a missing part-time agreement', () => {
  const row = {...gapRow, type:'非全職', monthlyHistory:history([leave('2026/11/11',240)], {特休:1}),
    leave:{asOf:'2026/11/30',start:'2026/01/01',entitlement:1680},
    leaveRegister:{annual:{asOf:'2026/11/30',start:'2026/01/01',entitlement:7,status:'已核對'},records:[]}};
  assert.equal(withMonthlyLeave(row,period).leavePendingReason,'待填約定工時');
  const outsideSupportedDay = {...row, leave:{...row.leave, entitlement:4200}};
  assert.equal(withMonthlyLeave(outsideSupportedDay,period).monthlyHistory[0].annualDaySeconds,null);
  const mismatched = {...row, leave:{...row.leave, asOf:'2026/10/31'}};
  assert.equal(withMonthlyLeave(mismatched,period).gap,null);
  const conflicting = withMonthlyLeave({...row, attendance:{annual:1}},period);
  assert.equal(conflicting.leaveIncomplete,true);
  assert.equal(conflicting.gap,null);
  assert.equal(withMonthlyLeave({...row, monthlyHistory:history([], {特休:1})},period).leaveIncomplete,true);
});

test('personal and overview balances show registered days using the individual agreement', () => {
  const row = {type:'時薪',leave:{asOf:'2026/11/30',start:'2026/04/07',remaining:1200},
    leaveRegister:{annual:{asOf:'2026/11/30',start:'2026/04/07',remaining:5,status:'已核對'}},
    monthlyHistory:[{month:'2026/11',contractMinutes:240}]};
  for (const useMinutes of [true,false]) {
    assert.equal(annualBalanceDays(row,'remaining',useMinutes),'5 天');
    assert.equal(annualBalanceDays({...row,monthlyHistory:[]},'remaining',useMinutes),'待填約定工時');
  }
  assert.equal(annualBalanceDays({...row,type:'月薪'},'remaining',true),'2.5 天');
});

test('part-time annual leave requires enough confirmed minutes when the personal day basis is unavailable', () => {
  const row = {...gapRow, type:'非全職', attendance:{annual:0,other:0}};
  const partial = withMonthlyLeave({...row, monthlyHistory:history([leave('2026/11/11',1)], {特休:2})},period);
  assert.equal(partial.leaveIncomplete,true);
  assert.equal(partial.gap,null);
  const sufficient = withMonthlyLeave({...row, monthlyHistory:history([leave('2026/11/11',240)], {特休:0.5})},period);
  assert.equal(sufficient.gap,null);
  assert.equal(sufficient.leavePendingReason,'待填約定工時');
});

test('hourly leave uses the employee-month agreement and never credits a missing basis as eight hours', () => {
  const row = {...gapRow, type:'時薪', leave:{asOf:'2026/11/30',start:'2026/01/01',entitlement:4800},
    leaveRegister:{annual:{asOf:'2026/11/30',start:'2026/01/01',entitlement:10,status:'已核對'},records:[]}};
  const evaluate = (minutes, entries, days) => withMonthlyLeave({...row, monthlyHistory:
    [{...history(entries,days)[0], contractMinutes:minutes}]},period);
  const verified=evaluate(240,[leave('2026/11/11',240)],{特休:1});
  assert.equal(verified.monthlyHistory[0].annualDaySeconds,14400);
  assert.equal(verified.appliedLeaveSeconds,14400);
  assert.equal(verified.gap.seconds,21600);
  const pending=evaluate(null,[leave('2026/11/11',480)],{特休:1});
  assert.equal(pending.leavePendingReason,'待填約定工時');
  assert.equal(pending.gap,null);
  assert.equal(pending.appliedLeaveSeconds,null);
  assert.deepEqual(pending.preLeaveGap,gapRow.gap);
  const partial=evaluate(240,[leave('2026/11/11',120)],{特休:1});
  assert.equal(partial.leavePendingReason,'請假時數待核對');
  const excess=evaluate(240,[leave('2026/11/11',480)],{特休:1});
  assert.equal(excess.leavePendingReason,'請假時數待核對');
  assert.equal(excess.gap,null);
  const other=evaluate(null,[leave('2026/11/11',120,'病假')],{特休:0,病假:0.25});
  assert.equal(other.gap.seconds,28800);
  assert.equal(evaluate(null,[],{特休:0}).gap.seconds,36000);
});

test('other leave in the attendance summary requires sufficient confirmed nonannual minutes within the report cutoff', () => {
  const annual = leave('2026/11/11',480);
  const other = leave('2026/11/12',240,'病假');
  const future = leave('2026/11/27',120,'事假');
  const row = {...gapRow, attendance:{annual:0,other:0.5}};
  for (const entries of [[annual], [annual,{...other,minutes:120},future]]) {
    const result = withMonthlyLeave({...row, monthlyHistory:history(entries)},period);
    assert.equal(result.leaveIncomplete,true);
    assert.equal(result.gap,null);
    assert.deepEqual(result.preLeaveGap,gapRow.gap);
  }
  assert.equal(withMonthlyLeave({...row, monthlyHistory:history([other])},period).gap.seconds,21600);
});

test('a rounded-looking monthly day still requires matching daily minutes', () => {
  const entries = [leave('2026/11/11',465)];
  const unmatched = withMonthlyLeave({...gapRow, monthlyHistory:history(entries, {特休:1})},period);
  assert.equal(unmatched.leaveIncomplete,true);
  assert.equal(unmatched.gap,null);
  const adjusted = withMonthlyLeave({...gapRow, monthlyHistory:history(entries, {特休:0.96875})},period);
  assert.equal(adjusted.gap.seconds,8100);
});

test('explicitly zero monthly leave keeps the raw gap and sufficient dated leave stops at zero', () => {
  assert.equal(withMonthlyLeave({...gapRow, monthlyHistory:history([])}, period).gap.seconds, 36000);
  assert.equal(withMonthlyLeave({...gapRow, monthlyHistory:history([leave('2026/11/11',720)], {特休:1.5})}, period).gap.seconds,0);
  assert.equal(withMonthlyLeave(gapRow, period).gap,null);
  assert.equal(withMonthlyLeave({gap:{hours:0,seconds:0,estimated:false}}, period).gap.seconds,0);

  const missingRawGap = withMonthlyLeave({gap:null, monthlyHistory:history([], {特休:1})}, period);
  assert.equal(missingRawGap.leaveIncomplete,true);
  assert.equal(missingRawGap.preLeaveGap,null);
  assert.equal(missingRawGap.gap,null);
});

test('current register fallback credits only known single days through its own cutoff', () => {
  const record = (start,end,minutes) => ({kind:'登錄',category:'特別休假',start,end,minutes,status:'僅登錄'});
  const row = {...gapRow, leaveRegister:{annual:{asOf:'2026/11/19'},records:[
    record('2026/11/19','2026/11/19',60),record('2026/11/20','2026/11/20',60),record('2026/11/14','2026/11/16',120)]}};
  const result = withMonthlyLeave(row,period);
  assert.equal(result.gap,null);
  assert.deepEqual(result.preLeaveGap,gapRow.gap);
  assert.equal(result.leaveIncomplete,true);
  assert.equal(withMonthlyLeave({...row,gap:{hours:10,seconds:null,estimated:false}},period).preLeaveGap.seconds,null);
});
