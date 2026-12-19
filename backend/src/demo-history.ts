import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { aws, db, lock, transaction } from './core.js';
import { datePlus, instantAt, today } from './calendar.js';
import { append } from './events.js';

const args = z.object({
  // Cognito's `sub` claim is UUID-shaped but may not use an RFC UUID variant.
  // Keep strict hyphenated-hex validation without rejecting the actual claim.
  subject: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  tenant: z.uuid(),
  habit: z.uuid(),
}).parse({
  subject: process.env.DEMO_COGNITO_SUBJECT,
  tenant: process.env.DEMO_TENANT,
  habit: process.env.DEMO_HABIT,
});

if (!aws || process.env.DEMO_HISTORY_ENABLED !== 'true' || process.env.DEMO_STAGE !== 'demo')
  throw new Error('Synthetic history is available only in the enabled AWS demo stage.');

try {
  await transaction(async (client) => {
    const { rows: members } = await client.query<{ member: string }>(
      `SELECT p.id AS member FROM identity.people p JOIN identity.memberships m ON m.member=p.id
       WHERE p.oidc_subject=$1 AND m.tenant=$2 AND m.role='organizer'`,
      [args.subject, args.tenant],
    );
    const member = members[0]?.member;
    if (!member) throw new Error('The designated registered user does not own this community.');
    const scope = [args.tenant, member, args.habit];
    await lock(client, 'schedule', ...scope);
    const { rows: habits } = await client.query<{ zone: string; minutes: number }>(
      'SELECT zone,minutes FROM activity.habits WHERE tenant=$1 AND member=$2 AND id=$3 FOR UPDATE', scope,
    );
    const habit = habits[0];
    if (!habit) throw new Error('Habit is unavailable for the designated member.');
    const marker = `demo-history-v1:${args.habit}`;
    const imported = await client.query('SELECT 1 FROM public.habitloop_migrations WHERE name=$1', [marker]);
    if (imported.rowCount) {
      console.log('Synthetic history already imported.');
      return;
    }
    const fresh = await client.query(
      `SELECT 1 FROM activity.schedules s
       WHERE s.tenant=$1 AND s.member=$2 AND s.habit=$3 AND s.version=1
       AND s.effective_date=$4 AND s.days @> ARRAY[1,2,3,4,5,6,7]
       AND s.preferred_time='18:30'
       AND NOT EXISTS (SELECT 1 FROM activity.schedules v WHERE (v.tenant,v.member,v.habit)=(s.tenant,s.member,s.habit) AND v.version<>1)
       AND NOT EXISTS (SELECT 1 FROM activity.logs l WHERE (l.tenant,l.member,l.habit)=(s.tenant,s.member,s.habit))
       AND NOT EXISTS (SELECT 1 FROM activity.missed m WHERE (m.tenant,m.member,m.habit)=(s.tenant,s.member,s.habit))
       AND NOT EXISTS (SELECT 1 FROM integration.connections c WHERE (c.tenant,c.member,c.habit)=(s.tenant,s.member,s.habit))`,
      [...scope, today(habit.zone)],
    );
    if (!fresh.rowCount) throw new Error('Choose a freshly created daily habit with an 18:30 schedule and no activity.');
    const start = datePlus(today(habit.zone), -16);
    await client.query(
      `UPDATE activity.schedules SET effective_date=$4,preferred_time='07:15'
       WHERE tenant=$1 AND member=$2 AND habit=$3 AND version=1`, [...scope, start],
    );
    await client.query(
      'INSERT INTO activity.schedules (tenant,member,habit,version,effective_date,days,preferred_time) VALUES ($1,$2,$3,2,$4,$5,\'18:30\')',
      [...scope, datePlus(start, 8), [1,2,3,4,5,6,7]],
    );
    for (const offset of [0, 1, 2, 3, 5, 7, 8, 10, 13]) {
      const date = datePlus(start, offset);
      const time = instantAt(date, offset < 8 ? '07:15' : '18:30', habit.zone);
      const id = randomUUID();
      await client.query(
        `INSERT INTO activity.logs VALUES ($1,$2,$3,$4,'manual',$5,$6,$6,$7,$8,1,$9,NULL,false)`,
        [...scope, id, habit.minutes, time, date, offset < 8 ? 1 : 2, `synthetic-${id}`],
      );
    }
    await client.query('INSERT INTO public.habitloop_migrations (name) VALUES ($1)', [marker]);
    await append(client, 'activity', 'HabitChanged.v1', { tenant: args.tenant, member }, { habitId: args.habit, synthetic: true });
    console.log('Imported nine synthetic completions across sixteen previous scheduled days.');
  });
} finally {
  await db().end();
}
