import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDate, instantAt } from '../backend/dist/calendar.js';
import { project, suggest } from '../backend/dist/projection.js';

const zone = 'America/New_York';
const now = new Date('2026-11-19T14:00:00Z');
const habit = {
  id: 'daily',
  name: 'Daily walk',
  zone,
  minutes: 30,
  schedules: [
    {
      version: 1,
      effective_date: '2026-11-10',
      days: [1, 2, 3, 4, 5, 6, 7],
      preferred_time: '07:15',
    },
  ],
};
const challenge = {
  id: 'thirty',
  name: '30-Day Walk',
  zone,
  starts: '2026-11-15',
  ends: '2026-12-14',
  minutes: 30,
  joined_at: '2026-11-15T14:00:00Z',
};
const walk = (id, date, source = 'manual', overrides = {}) => ({
  id,
  habit: habit.id,
  minutes: 35,
  source,
  occurred_at: instantAt(date, '08:00', zone),
  received_at: instantAt(date, '08:10', zone),
  habit_date: date,
  schedule_version: 1,
  revision: 1,
  deleted: false,
  request_hash: null,
  ...overrides,
});

test('the local date and schedule survive a UTC date boundary and DST', () => {
  assert.equal(localDate('2026-11-02T03:30:00Z', zone), '2026-11-01');
  assert.equal(instantAt('2026-11-01', '07:15', zone), '2026-11-01T12:15:00Z');
});

test('manual and wearable records earn only one daily credit and corrections can remove a credit', () => {
  const logs = [
    walk('manual', '2026-11-17'),
    walk('wearable', '2026-11-17', 'wearable'),
    walk('next', '2026-11-18'),
  ];
  const summary = project({ habits: [habit], logs }, [challenge], now, 3);
  assert.equal(summary.activityIds.length, 3);
  assert.equal(summary.habits[0].totalDays, 2);
  assert.equal(summary.habits[0].streak, 2);
  assert.equal(summary.challenges[0].days, 2);
  const corrected = project(
    { habits: [habit], logs: [...logs.slice(0, 2), { ...logs[2], minutes: 12, revision: 2 }] },
    [challenge],
    now,
    4,
  );
  assert.equal(corrected.challenges[0].days, 1);
});

test('challenge credit excludes pre-join and late delivery even when a personal walk qualifies', () => {
  const logs = [
    walk('before', '2026-11-15'),
    walk('late', '2026-11-16', 'wearable', { received_at: '2026-11-19T12:00:00Z' }),
    walk('good', '2026-11-17'),
  ];
  assert.equal(project({ habits: [habit], logs }, [challenge], now, 1).challenges[0].days, 1);
  assert.equal(project({ habits: [habit], logs }, [challenge], now, 1).habits[0].totalDays, 3);
});

test('a timing recommendation requires sufficient scheduled opportunities and a 20 point improvement', () => {
  const view = {
    preferredTime: '18:30',
    morning: { scheduled: 8, completed: 6 },
    evening: { scheduled: 8, completed: 3 },
    days: [1],
  };
  assert.deepEqual(suggest(view).proposal, { preferredTime: '07:15' });
  assert.equal(suggest({ ...view, morning: { scheduled: 4, completed: 4 } }), undefined);
  assert.equal(suggest({ ...view, morning: { scheduled: 8, completed: 4 } }), undefined);
});

test('daily occurrence states distinguish scheduled, missed, pending and corrected completions', () => {
  const scheduled = { ...habit, schedules: [{ ...habit.schedules[0], days: [1, 3, 4] }] };
  const date = '2026-11-19';
  const marker = { habit: habit.id, habit_date: date, schedule_version: 1 };
  const calculate = (logs, missed = []) =>
    project({ habits: [scheduled], logs, missed }, [], now, 1).habits[0];
  const status = (view, day) => view.recent.find(item => item.date === day).status;
  assert.equal(status(calculate([]), date), 'pending');
  assert.equal(status(calculate([]), '2026-11-18'), 'missed');
  assert.equal(status(calculate([]), '2026-11-17'), 'unscheduled');
  assert.equal(status(calculate([], [marker]), date), 'missed');
  assert.equal(status(calculate([walk('complete', date)], [marker]), date), 'completed');
  assert.equal(status(calculate([walk('complete', date, 'wearable', { minutes: 12 })], [marker]), date), 'missed');
  assert.equal(status(calculate([walk('complete', date, 'wearable', { deleted: true })]), date), 'pending');
});
