import type { Habit, Log, Missed, Snapshot } from './activity.js';
import type { Challenge } from './challenge.js';
import { datePlus, dayOfWeek, localDate } from './calendar.js';

export type Counts = { scheduled: number; completed: number };
export type Occurrence = {
  date: string;
  status: 'pending' | 'completed' | 'missed' | 'unscheduled';
  scheduleVersion?: number;
};
export type HabitView = {
  id: string;
  name: string;
  latestVersion: number;
  preferredTime: string;
  days: number[];
  streak: number;
  totalDays: number;
  morning: Counts;
  evening: Counts;
  weeks: Counts[];
  zone: string;
  recent: (Occurrence & { done: boolean })[];
};
export type Summary = {
  version: number;
  updatedAt: string;
  activityIds: string[];
  habits: HabitView[];
  challenges: { id: string; name: string; days: number }[];
};

export const scheduledOn = (habit: Habit, date: string) =>
  habit.schedules.findLast((rule) => rule.effective_date <= date);
export function occurrence(habit: Habit, date: string, today: string, logs: Log[], missed: Missed[]): Occurrence {
  const schedule = scheduledOn(habit, date);
  if (!schedule || !schedule.days.includes(dayOfWeek(date))) return { date, status: 'unscheduled' };
  const completed = logs.some((log) => log.habit === habit.id && log.habit_date === date && !log.deleted && log.minutes >= habit.minutes);
  const marked = missed.some((item) => item.habit === habit.id && item.habit_date === date);
  return {
    date,
    scheduleVersion: schedule.version,
    status: completed ? 'completed' : marked || date < today ? 'missed' : 'pending',
  };
}
const empty = (): Counts => ({ scheduled: 0, completed: 0 });

export function project(
  snapshot: Snapshot,
  challenges: Challenge[],
  now: Date,
  version: number,
): Summary {
  const activeLogs = snapshot.logs.filter((log) => !log.deleted);
  const habits = snapshot.habits.map((habit) => {
    const habitLogs = activeLogs.filter((log) => log.habit === habit.id);
    const missed = (snapshot.missed ?? []).filter((item) => item.habit === habit.id);
    const date = localDate(now, habit.zone);
    const morning = empty(),
      evening = empty(),
      weeks = Array.from({ length: 4 }, empty);
    let streak = 0,
      streakOpen = true,
      totalDays = 0;
    const recent: HabitView['recent'] = [];
    for (let offset = 0; offset < 90; offset++) {
      const day = datePlus(date, -offset);
      const schedule = scheduledOn(habit, day);
      if (!schedule) break;
      const state = occurrence(habit, day, date, habitLogs, missed);
      const completed = state.status === 'completed';
      if (offset < 7) recent.unshift({ ...state, done: completed });
      if (!schedule.days.includes(dayOfWeek(day))) continue;
      if (completed) totalDays++;
      if (streakOpen) {
        if (completed) streak++;
        else if (state.status === 'missed') streakOpen = false;
      }
      if (offset >= 1 && offset <= 28) {
        const window = schedule.preferred_time < '12:00' ? morning : evening;
        const week = weeks[Math.floor((offset - 1) / 7)];
        window.scheduled++;
        week.scheduled++;
        if (completed) {
          window.completed++;
          week.completed++;
        }
      }
    }
    const latest = habit.schedules.at(-1)!;
    return {
      id: habit.id,
      name: habit.name,
      zone: habit.zone,
      latestVersion: latest.version,
      preferredTime: latest.preferred_time,
      days: latest.days,
      streak,
      totalDays,
      morning,
      evening,
      weeks,
      recent,
    };
  });
  return {
    version,
    updatedAt: now.toISOString(),
    activityIds: activeLogs.slice(0, 40).map((log) => log.id),
    habits,
    challenges: challenges.map((c) => {
      const credited = new Set<string>();
      for (const log of activeLogs) {
        const occured = new Date(log.occurred_at).getTime();
        const received = new Date(log.received_at).getTime();
        if (
          !c.joined_at ||
          occured < new Date(c.joined_at).getTime() ||
          received - occured > 48 * 60 * 60 * 1000 ||
          log.minutes < c.minutes
        )
          continue;
        const date = localDate(log.occurred_at, c.zone);
        if (date >= c.starts && date <= c.ends) credited.add(date);
      }
      return { id: c.id, name: c.name, days: credited.size };
    }),
  };
}

export function suggest(habit: HabitView) {
  const currentMorning = habit.preferredTime < '12:00';
  const current = currentMorning ? habit.morning : habit.evening;
  const other = currentMorning ? habit.evening : habit.morning;
  if (
    current.scheduled >= 5 &&
    other.scheduled >= 5 &&
    5 * (other.completed * current.scheduled - current.completed * other.scheduled) >=
      current.scheduled * other.scheduled
  ) {
    return {
      kind: 'timing',
      proposal: { preferredTime: currentMorning ? '18:30' : '07:15' },
      evidence: { morning: habit.morning, evening: habit.evening },
    };
  }
  if (
    habit.days.length > 1 &&
    habit.weeks.every((week) => week.scheduled > 0 && week.completed < habit.days.length)
  ) {
    return {
      kind: 'frequency',
      proposal: { days: habit.days.slice(0, -1) },
      evidence: { weeks: habit.weeks },
    };
  }
}
