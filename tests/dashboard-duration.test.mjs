import test from 'node:test';
import assert from 'node:assert/strict';
import { overviewDuration } from '../hours-dashboard.mjs';

test('exact seconds round once to the nearest whole minute, carrying into the next hour', () => {
  for (const [seconds, hours, minutes] of [
    [0, 0, 0],
    [29, 0, 0],
    [30, 0, 1],
    [3569, 0, 59],
    [3570, 1, 0],
    [998 * 60, 16, 38],
    [915 * 60, 15, 15],
    [147 * 60, 2, 27],
  ]) {
    assert.deepEqual(overviewDuration(seconds, null), {hours, minutes, approximate: false});
  }
});

test('historical decimal hours convert to minutes and keep their approximate status', () => {
  for (const [sourceHours, hours, minutes] of [
    [0, 0, 0],
    [36.05, 36, 3],
    [145.98, 145, 59],
    [186.37, 186, 22],
    [48.97, 48, 58],
    [136.25, 136, 15],
    [36.55, 36, 33],
  ]) {
    assert.deepEqual(overviewDuration(null, sourceHours), {hours, minutes, approximate: true});
  }
});

test('trusted seconds take precedence even when rounded display hours would select another minute', () => {
  // 1:00:29 rounds to 1:00, while the displayed 1.01 hours rounds to 1:01.
  assert.deepEqual(overviewDuration(3629, 1.01), {hours: 1, minutes: 0, approximate: false});
  assert.deepEqual(overviewDuration(0, 8), {hours: 0, minutes: 0, approximate: false});
});

test('unavailable durations stay distinct from confirmed zero and invalid seconds allow a valid fallback', () => {
  assert.equal(overviewDuration(null, null), null);
  assert.equal(overviewDuration(undefined, undefined), null);
  assert.equal(overviewDuration(-1, -1), null);
  assert.equal(overviewDuration(null, Infinity), null);
  assert.deepEqual(overviewDuration(1.5, 2.5), {hours: 2, minutes: 30, approximate: true});
});
