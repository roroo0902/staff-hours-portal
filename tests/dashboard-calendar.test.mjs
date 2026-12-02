import assert from 'node:assert/strict';
import test from 'node:test';
import { reportWeeks } from '../hours-dashboard.mjs';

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
