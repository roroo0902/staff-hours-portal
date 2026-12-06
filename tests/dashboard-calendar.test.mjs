import assert from 'node:assert/strict';
import test from 'node:test';
import { reportWeeks, withMonthlyLeave } from '../hours-dashboard.mjs';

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
const leave = (date, minutes, category = '特休', status = '已登錄') => ({date, minutes, category, status});
const history = entries => [{month:'2026/11', days:{特休:9}, entries}];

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
  const adjust = entries => withMonthlyLeave({...gapRow,weeks:[week],monthlyHistory:history(entries)},period).weeks[0];
  const settled = adjust([leave('2026/11/03',120,'公喪假','待核對：假別細分')]);
  assert.equal(settled.gap.seconds,36000);
  assert.equal(settled.leaveGap.seconds,28800);
  assert.equal(adjust([{...leave('2026/11/03',120),end:'2026/11/04'}]).leaveGap,null);
  assert.equal(adjust([leave('2026/11/03',null)]).leaveGap,null);
  assert.equal(adjust([]).leaveGap,null);
  assert.equal(adjust([leave('2026/11/09',null)]).leaveGap.seconds,36000);
});

test('dated statutory leave credits hours once up to the gap; unresolved other leave and period-only cases do not', () => {
  const entries = [leave('2026/11/02',480,'公喪假'),leave('2026/11/03',480,'公喪假'),leave('2026/11/04',480,'公喪假'),
    leave('2026/11/05',30,'其他假期'), {...leave('2026/11/06',60,'其他假期'),confirmedOther:true}];
  const result = withMonthlyLeave({gap:{hours:998/60, seconds:59880, estimated:false},monthlyHistory:history(entries)},period);
  assert.equal(result.gap.seconds,0);
  assert.equal(result.appliedLeaveSeconds,59880);
  assert.equal(result.leaveSeconds,25*3600);
  assert.equal(result.leaveIncomplete,true);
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

test('unconfirmed entries stay pending, monthly days alone do not count, and gaps stop at zero', () => {
  const entries = [leave('2026/11/11',240), leave('2026/11/12',480,'特休','待核對'), leave('2026/11/13', null,'假別待核')];
  const result = withMonthlyLeave({...gapRow, monthlyHistory:history(entries)}, period);
  assert.equal(result.leaveSeconds, 14400);
  assert.deepEqual(result.gap, {seconds:21600,hours:6,estimated:true});
  assert.equal(withMonthlyLeave({...gapRow, monthlyHistory:history([])}, period).gap.seconds, 36000);
  assert.equal(withMonthlyLeave({...gapRow, monthlyHistory:history([leave('2026/11/11',720)])}, period).gap.seconds,0);
  assert.equal(withMonthlyLeave({...gapRow, monthlyHistory:history(entries),gap:null}, period).gap,null);
  assert.equal(withMonthlyLeave(gapRow, period).gap,null);
  assert.equal(withMonthlyLeave({gap:{hours:0,seconds:0,estimated:false}}, period).gap.seconds,0);
});

test('current register fallback credits only known single days through its own cutoff', () => {
  const record = (start,end,minutes) => ({kind:'登錄',category:'特別休假',start,end,minutes,status:'僅登錄'});
  const row = {...gapRow, leaveRegister:{annual:{asOf:'2026/11/19'},records:[
    record('2026/11/19','2026/11/19',60),record('2026/11/20','2026/11/20',60),record('2026/11/14','2026/11/16',120)]}};
  const result = withMonthlyLeave(row,period);
  assert.deepEqual(result.gap, {hours:9,seconds:32400,estimated:true});
  assert.equal(result.leaveIncomplete,true);
  assert.equal(withMonthlyLeave({...row,gap:{hours:10,seconds:null,estimated:false}},period).gap.seconds,null);
});
