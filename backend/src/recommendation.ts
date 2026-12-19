import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actor, db, Fault, hash, lock, ref, serviceCall, subjectPath, transaction } from './core.js';
import { suggest, type Summary } from './projection.js';

type Proposal = { preferredTime?: string; days?: number[] };
type Suggestion = {
  id: string;
  habit: string;
  version: number;
  kind: string;
  proposal: Proposal;
  evidence: object;
  status: string;
};
export function register(app: FastifyInstance) {
  app.get('/recommendations', async (req) => {
    const a = await actor(req);
    const summary = await serviceCall<Summary>('analytics', subjectPath('/internal/insights', a));
    const results = [];
    for (const habit of summary.habits) {
      const item = suggest(habit);
      if (!item) continue;
      const id = hash(
        JSON.stringify([habit.id, habit.latestVersion, item.kind, item.proposal, 'rule-v1']),
      ).slice(0, 24);
      const r = await db().query<Suggestion>(
        `INSERT INTO recommendation.suggestions VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')
        ON CONFLICT(tenant,member,id) DO UPDATE SET evidence=excluded.evidence
        RETURNING id,habit,version,kind,proposal,evidence,status`,
        [a.tenant, a.member, id, habit.id, habit.latestVersion, item.kind, item.proposal, item.evidence],
      );
      if (r.rows[0]?.status === 'pending') results.push({ ...r.rows[0], name: habit.name });
    }
    return results;
  });
  for (const action of ['apply', 'dismiss'] as const) {
    app.post(`/recommendations/:id/${action}`, async (req) => {
      const a = await actor(req);
      const { id } = z.object({ id: ref }).parse(req.params);
      const { expected } = z.object({ expected: z.number().int().positive() }).parse(req.body);
      return transaction(async (client) => {
        await lock(client, 'recommendation', a.tenant, a.member, id);
        const row = (
          await client.query<Suggestion>(
            'SELECT * FROM recommendation.suggestions WHERE tenant=$1 AND member=$2 AND id=$3',
            [a.tenant, a.member, id],
          )
        ).rows[0];
        if (!row) throw new Fault(404, 'Recommendation is unavailable.');
        if (row.version !== expected) throw new Fault(409, 'Refresh the recommendation.');
        const next = action === 'apply' ? 'applied' : 'dismissed';
        if (row.status === next) return { status: next };
        if (row.status !== 'pending') throw new Fault(409, 'This recommendation was already resolved.');
        const schedule =
          action === 'apply'
            ? await serviceCall('activity', '/internal/schedule', {
                tenant: a.tenant,
                member: a.member,
                habit: row.habit,
                expected,
                changeId: id,
                ...row.proposal,
              })
            : undefined;
        await client.query(
          'UPDATE recommendation.suggestions SET status=$4 WHERE tenant=$1 AND member=$2 AND id=$3',
          [a.tenant, a.member, id, next],
        );
        return { status: next, schedule };
      });
    });
  }
}
