import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  actor,
  db,
  Fault,
  hash,
  internal,
  lock,
  ref,
  scopeQuery,
  serviceCall,
  subjectPath,
  transaction,
} from './core.js';
import { append, type Event } from './events.js';
import { datePlus, dayOfWeek, localDate, today, validZone } from './calendar.js';
import { occurrence, scheduledOn, type Occurrence } from './projection.js';

export type Schedule = {
  version: number;
  effective_date: string;
  days: number[];
  preferred_time: string;
};
export type Habit = { id: string; name: string; zone: string; minutes: number; schedules: Schedule[] };
export type Log = {
  id: string;
  habit: string;
  source: 'manual' | 'wearable';
  minutes: number;
  occurred_at: string;
  received_at: string;
  habit_date: string;
  schedule_version: number;
  revision: number;
  deleted: boolean;
  request_hash: string | null;
};
export type Missed = { habit: string; habit_date: string; schedule_version: number };
export type Snapshot = { habits: Habit[]; logs: Log[]; missed: Missed[]; today: Record<string, Occurrence> };
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const days = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .transform((d) => [...new Set(d)].sort());
const walk = z.object({
  occurredAt: z.iso.datetime({ offset: true }),
  durationMinutes: z.number().int().min(1).max(1440),
});
const scoped = (item: { tenant: string; member: string }) => [item.tenant, item.member];
const idParam = z.object({ id: ref });

async function read(
  tenant: string,
  member: string,
  client: PoolClient | ReturnType<typeof db> = db(),
): Promise<Snapshot> {
  const habits = (
    await client.query<Habit>(
      `SELECT h.id,h.name,h.zone,h.minutes,
    json_agg(json_build_object('version',s.version,'effective_date',s.effective_date,'days',s.days,'preferred_time',s.preferred_time)
      ORDER BY s.effective_date,s.version) AS schedules
    FROM activity.habits h JOIN activity.schedules s ON (h.tenant,h.member,h.id)=(s.tenant,s.member,s.habit)
    WHERE h.tenant=$1 AND h.member=$2 GROUP BY h.tenant,h.member,h.id ORDER BY h.created_at DESC`,
      [tenant, member],
    )
  ).rows;
  const logs = (
    await client.query<Log>(
      `SELECT id,habit,source,minutes,occurred_at,received_at,habit_date::text,
    schedule_version,revision,deleted,request_hash FROM activity.logs
    WHERE tenant=$1 AND member=$2 AND occurred_at>now()-interval '90 days' AND NOT deleted ORDER BY occurred_at DESC`,
      [tenant, member],
    )
  ).rows;
  const missed = (
    await client.query<Missed>(
      `SELECT habit,habit_date::text,schedule_version FROM activity.missed
       WHERE tenant=$1 AND member=$2 AND habit_date>=current_date-91`,
      [tenant, member],
    )
  ).rows;
  const occurrences = Object.fromEntries(habits.map((habit) => {
    const date = today(habit.zone);
    return [habit.id, occurrence(habit, date, date, logs, missed)];
  }));
  return { habits, logs, missed, today: occurrences };
}
async function habitOn(
  client: PoolClient,
  tenant: string,
  member: string,
  id: string,
  occurredAt: string,
) {
  const query = await client.query<{ zone: string }>(
    `SELECT zone FROM activity.habits WHERE tenant=$1 AND member=$2 AND id=$3`,
    [tenant, member, id],
  );
  const zone = query.rows[0]?.zone;
  if (!zone) throw new Fault(404, 'Habit is unavailable.');
  const date = localDate(occurredAt, zone);
  const schedule = await client.query<{ version: number }>(
    `SELECT version FROM activity.schedules
    WHERE tenant=$1 AND member=$2 AND habit=$3 AND effective_date<=$4 ORDER BY effective_date DESC,version DESC LIMIT 1`,
    [tenant, member, id, date],
  );
  if (!schedule.rows[0]) throw new Fault(422, 'The activity predates this habit.');
  return { date, version: schedule.rows[0].version };
}

export function register(app: FastifyInstance) {
  app.get('/habits', async (req) => {
    const a = await actor(req);
    return transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return read(a.tenant, a.member, client);
    });
  });
  app.get('/internal/snapshot', async (req) => {
    internal(req);
    const a = scopeQuery.parse(req.query);
    return transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      return read(a.tenant, a.member, client);
    });
  });
  app.post('/habits', async (req, reply) => {
    const a = await actor(req);
    const input = z
      .object({
        name: z.string().trim().min(2).max(80),
        zone: z.string().refine(validZone),
        minutes: z.number().int().min(1).max(1440),
        days,
        preferredTime: clock,
      })
      .parse(req.body);
    const id = randomUUID();
    await transaction(async (client) => {
      await client.query(
        'INSERT INTO activity.habits (tenant,member,id,name,zone,minutes) VALUES ($1,$2,$3,$4,$5,$6)',
        [...scoped(a), id, input.name, input.zone, input.minutes],
      );
      await client.query('INSERT INTO activity.schedules VALUES ($1,$2,$3,1,$4,$5,$6)', [
        ...scoped(a),
        id,
        today(input.zone),
        input.days,
        input.preferredTime,
      ]);
      await append(client, 'activity', 'HabitChanged.v1', a, { habitId: id, version: 1 });
    });
    return reply.code(201).send({ id, version: 1 });
  });
  app.post('/habits/:id/missed', async (req) => {
    const a = await actor(req);
    const { id } = idParam.parse(req.params);
    const input = z.object({ date: z.iso.date(), expected: z.number().int().positive() }).parse(req.body);
    return transaction(async (client) => {
      await lock(client, 'schedule', a.tenant, a.member, id);
      const snapshot = await read(a.tenant, a.member, client);
      const habit = snapshot.habits.find((item) => item.id === id);
      if (!habit) throw new Fault(404, 'Habit is unavailable.');
      const date = today(habit.zone);
      const schedule = scheduledOn(habit, input.date);
      if (input.date > date || !schedule || !schedule.days.includes(dayOfWeek(input.date)))
        throw new Fault(422, 'Choose a past or current scheduled day.');
      if (schedule.version !== input.expected)
        throw new Fault(409, 'The schedule changed. Refresh the habit.');
      const result = await client.query(
        `INSERT INTO activity.missed (tenant,member,habit,habit_date,schedule_version)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING habit`,
        [...scoped(a), id, input.date, schedule.version],
      );
      const eventId = result.rowCount
        ? await append(client, 'activity', 'OccurrenceMissed.v1', a, { habitId: id, date: input.date, version: schedule.version })
        : undefined;
      return { date: input.date, reused: !result.rowCount, eventId };
    });
  });
  app.post('/habits/:id/completions', async (req, reply) => {
    const a = await actor(req);
    const { id: habit } = idParam.parse(req.params);
    const input = walk.partial({ occurredAt: true }).parse(req.body);
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    const key = ref.parse(req.headers['idempotency-key']);
    if (new Date(occurredAt).getTime() > Date.now() + 300_000)
      throw new Fault(422, 'Choose a time in the past.');
    const digest = hash(
      JSON.stringify([
        habit,
        input.occurredAt ? new Date(input.occurredAt).toISOString() : null,
        input.durationMinutes,
      ]),
    );
    const result = await transaction(async (client) => {
      await lock(client, 'manual', a.tenant, a.member, key);
      const previous = (
        await client.query<Log>(
          `SELECT *,habit_date::text AS habit_date FROM activity.logs WHERE tenant=$1 AND member=$2 AND source='manual' AND duplicate_key=$3`,
          [...scoped(a), key],
        )
      ).rows[0];
      if (previous) {
        if (previous.request_hash !== digest)
          throw new Fault(409, 'This submission key belongs to a different walk.');
        return { id: previous.id, date: previous.habit_date, reused: true };
      }
      await lock(client, 'schedule', a.tenant, a.member, habit);
      const schedule = await habitOn(client, a.tenant, a.member, habit, occurredAt);
      const id = randomUUID();
      await client.query(
        `INSERT INTO activity.logs VALUES ($1,$2,$3,$4,'manual',$5,$6,now(),$7,$8,1,$9,$10,false)`,
        [
          ...scoped(a),
          habit,
          id,
          input.durationMinutes,
          occurredAt,
          schedule.date,
          schedule.version,
          key,
          digest,
        ],
      );
      const eventId = await append(client, 'activity', 'ActivityRecorded.v1', a, {
        activityId: id,
        activityVersion: 1,
        habitId: habit,
        source: 'manual',
      });
      return { id, date: schedule.date, eventId, reused: false };
    });
    return reply.code(result.reused ? 200 : 201).send(result);
  });
  app.post('/internal/schedule', async (req) => {
    internal(req);
    const input = scopeQuery
      .extend({
        habit: ref,
        expected: z.number().int().positive(),
        preferredTime: clock.optional(),
        days: days.optional(),
        changeId: ref,
      })
      .parse(req.body);
    if (!input.preferredTime && !input.days) throw new Fault(422, 'A schedule change is required.');
    return transaction(async (client) => {
      await lock(client, 'schedule', input.tenant, input.member, input.habit);
      const prior = (
        await client.query<{ version: number; effective_date: string }>(
          'SELECT version,effective_date::text FROM activity.schedules WHERE tenant=$1 AND member=$2 AND habit=$3 AND change_id=$4',
          [...scoped(input), input.habit, input.changeId],
        )
      ).rows[0];
      if (prior) return { version: prior.version, effectiveDate: prior.effective_date };
      const current = (
        await client.query<Schedule & { zone: string }>(
          `SELECT s.*,h.zone FROM activity.schedules s JOIN activity.habits h
        ON (h.tenant,h.member,h.id)=(s.tenant,s.member,s.habit)
        WHERE s.tenant=$1 AND s.member=$2 AND s.habit=$3 ORDER BY version DESC LIMIT 1`,
          [...scoped(input), input.habit],
        )
      ).rows[0];
      if (!current) throw new Fault(404, 'Habit is unavailable.');
      if (current.version !== input.expected)
        throw new Fault(409, 'The schedule changed. Refresh the recommendation.');
      const version = current.version + 1;
      const date = datePlus(today(current.zone), 1);
      await client.query('INSERT INTO activity.schedules VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
        ...scoped(input),
        input.habit,
        version,
        date,
        input.days ?? current.days,
        input.preferredTime ?? current.preferred_time,
        input.changeId,
      ]);
      await append(client, 'activity', 'HabitChanged.v1', input, { habitId: input.habit, version });
      return { version, effectiveDate: date };
    });
  });
}

export const normalized = walk.extend({
  connection: ref,
  habit: ref,
  providerActivity: ref,
  revision: z.number().int().positive(),
  operation: z.enum(['upsert', 'delete']),
  receivedAt: z.iso.datetime(),
});

export async function applyPartner(event: Event) {
  const input = normalized.parse(event.detail);
  const path = subjectPath(`/internal/connections/${encodeURIComponent(input.connection)}`, event);
  const connection = await serviceCall<{ active: boolean; habit: string }>('integration', path);
  if (!connection.active || connection.habit !== input.habit) return;
  const key = JSON.stringify([input.connection, input.providerActivity]);
  await transaction(async (client) => {
    await lock(client, 'wearable', event.tenant, event.member, key);
    const previous = (
      await client.query<Log>(
        `SELECT * FROM activity.logs WHERE tenant=$1 AND member=$2 AND source='wearable' AND duplicate_key=$3`,
        [...scoped(event), key],
      )
    ).rows[0];
    if (previous && previous.revision >= input.revision) return;
    const id = previous?.id ?? randomUUID();
    await lock(client, 'schedule', event.tenant, event.member, input.habit);
    const schedule = await habitOn(client, event.tenant, event.member, input.habit, input.occurredAt);
    await client.query(
      `INSERT INTO activity.logs VALUES ($1,$2,$3,$4,'wearable',$5,$6,$7,$8,$9,$10,$11,NULL,$12)
      ON CONFLICT (tenant,member,id) DO UPDATE SET minutes=excluded.minutes,occurred_at=excluded.occurred_at,
      habit_date=excluded.habit_date,schedule_version=excluded.schedule_version,revision=excluded.revision,deleted=excluded.deleted`,
      [
        ...scoped(event),
        input.habit,
        id,
        input.durationMinutes,
        input.occurredAt,
        input.receivedAt,
        schedule.date,
        schedule.version,
        input.revision,
        key,
        input.operation === 'delete',
      ],
    );
    await append(
      client,
      'activity',
      previous ? 'ActivityCorrected.v1' : 'ActivityRecorded.v1',
      event,
      { activityId: id, activityVersion: input.revision, habitId: input.habit, source: 'wearable' },
      event.correlationId,
    );
  });
}
