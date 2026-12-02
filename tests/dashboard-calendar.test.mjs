import assert from 'node:assert/strict';
import test from 'node:test';
import { reportWeeks, weeklyAnnualLeave } from '../hours-dashboard.mjs';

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

const chosenWeek = {number: 4, start: '2026/11/16', end: '2026/11/22'};
const leave = (date, minutes, category = '特休', status = '已登錄') => ({date, minutes, category, status});

test('weekly leave uses only dated entries in the selected week and counts a shared source once', () => {
  const entries = [leave('2026/11/15', 100), leave('2026/11/16', 90.5), leave('2026/11/16', 30),
    leave('2026/11/22', 240), leave('2026/11/22', 300, '病假'), leave('2026/11/23', 480)];
  const row = {monthlyHistory:[{month:'2026/11', days:{特休:9}, entries}],
    leaveRegister:{annual:{asOf:'2026/11/30'}, records:[
      {kind:'登錄', category:'特休', start:'2026/11/22', end:'2026/11/22', minutes:240}]}};
  const result = weeklyAnnualLeave(row, chosenWeek);
  assert.deepEqual([...result.days], [['2026/11/16',{seconds:7230,pending:false}],['2026/11/22',{seconds:14400,pending:false}]]);
  assert.equal(result.note,'');
});

test('pending time, unclassified leave, and an undated monthly balance stay distinct', () => {
  const history = {month:'2026/11', days:{特休:9}, entries:[]};
  const row = {monthlyHistory:[history]};
  assert.match(weeklyAnnualLeave(row, chosenWeek).note, /沒有已登錄/);
  history.entries.push(leave('2026/11/18', null, '特休', '待核對'), leave('2026/11/20', 240, '假別待核'));
  const result = weeklyAnnualLeave(row, chosenWeek);
  assert.deepEqual([...result.days], [['2026/11/18',{seconds:null,pending:true}]]);
  assert.match(result.note, /待核對/);
  assert.match(weeklyAnnualLeave({}, chosenWeek).note, /尚未提供/);
  assert.match(weeklyAnnualLeave(row, {...chosenWeek, future:true}).note, /尚未納入/);
});

test('a month awaiting close uses the available daily register through its cutoff', () => {
  const row = {leaveRegister:{annual:{asOf:'2026/11/19'}, records:[
    {kind:'登錄',category:'特別休假',start:'2026/11/19',end:'2026/11/19',minutes:60,status:'僅登錄'},
    {kind:'登錄',category:'特休',start:'2026/11/20',end:'2026/11/20',minutes:480,status:'僅登錄'},
    {kind:'案件',category:'特休',start:'2026/11/16',end:'2026/11/22',minutes:null}]}};
  const result = weeklyAnnualLeave(row, chosenWeek);
  assert.deepEqual([...result.days], [['2026/11/19',{seconds:3600,pending:false}]]);
  assert.match(result.note, /截至 11\/19/);
});
