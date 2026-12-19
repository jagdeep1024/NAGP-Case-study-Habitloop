import type { FastifyInstance } from 'fastify';
import { actor, internal, lock, ref, scopeQuery, serviceCall, subjectPath, transaction } from './core.js';
import { z } from 'zod';
import { cohortTotals, getSummary, saveContribution, saveSummary } from './dynamo.js';
import { today } from './calendar.js';
import { project, type Summary } from './projection.js';
import type { Snapshot } from './activity.js';
import type { Challenge } from './challenge.js';
import type { Event } from './events.js';

type Subject = { tenant: string; member: string };
export async function refresh(subject: Subject) {
  return transaction(async (client) => {
    await lock(client, 'analytics', subject.tenant, subject.member);
    const [snapshot, challenges, prior] = await Promise.all([
      serviceCall<Snapshot>('activity', subjectPath('/internal/snapshot', subject)),
      serviceCall<Challenge[]>('challenge', subjectPath('/internal/joined', subject)),
      getSummary<Summary>(subject.tenant, subject.member),
    ]);
    const summary = project(snapshot, challenges, new Date(), (prior?.version ?? 0) + 1);
    for (const challenge of summary.challenges)
      await saveContribution(subject.tenant, subject.member, challenge.id, summary.version, challenge.days);
    await saveSummary(subject.tenant, subject.member, summary);
    return summary;
  });
}
export async function onEvent(event: Event) {
  // Recalculate from current scoped facts. Redelivery and stale events cannot add another credit.
  await refresh(event);
}
async function get(subject: Subject) {
  const cached = await getSummary<Summary>(subject.tenant, subject.member);
  return cached && Date.now() - Date.parse(cached.updatedAt) < 60 * 60 * 1000
    && cached.habits.every(habit => habit.zone && habit.recent.at(-1)?.date === today(habit.zone))
    ? cached
    : refresh(subject);
}
export function register(app: FastifyInstance) {
  app.get('/summary', async (req) => get(await actor(req)));
  app.get('/challenges/:id/cohort', async (req) => {
    const a = await actor(req);
    const { id } = z.object({ id: ref }).parse(req.params);
    const access = await serviceCall<{ participants: number }>(
      'challenge', `/challenges/${encodeURIComponent(id)}/cohort-access`, undefined, req.headers.authorization,
    );
    return { ...access, ...await cohortTotals(a.tenant, id) };
  });
  app.get('/internal/insights', async (req) => {
    internal(req);
    return refresh(scopeQuery.parse(req.query));
  });
}
