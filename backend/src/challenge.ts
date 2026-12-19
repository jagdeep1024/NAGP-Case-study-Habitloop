import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actor, db, Fault, internal, lock, ref, scopeQuery, serviceCall, transaction } from './core.js';
import { validZone } from './calendar.js';
import { append } from './events.js';

export type Challenge = {
  id: string;
  name: string;
  visibility: 'public' | 'private';
  zone: string;
  starts: string;
  ends: string;
  minutes: number;
  joined_at: string | null;
  invite: string | null;
};
const list = (tenant: string, member: string, joinedOnly: boolean, organizer = false) =>
  db().query<Challenge>(
    `
  SELECT c.id,c.name,c.visibility,c.zone,c.starts::text,c.ends::text,c.minutes,p.joined_at,i.id AS invite
  FROM challenge.challenges c
  LEFT JOIN challenge.participation p ON (p.tenant,p.challenge,p.member)=(c.tenant,c.id,$2)
  LEFT JOIN LATERAL (SELECT id FROM challenge.invites WHERE tenant=c.tenant AND challenge=c.id AND member=$2
    AND expires_at>now() AND accepted_at IS NULL ORDER BY expires_at DESC LIMIT 1) i ON true
  WHERE c.tenant=$1 AND (p.member IS NOT NULL OR (NOT $3::boolean AND (c.visibility='public' OR i.id IS NOT NULL OR $4::boolean)))
  ORDER BY c.starts DESC,c.id LIMIT 100`,
    [tenant, member, joinedOnly, organizer],
  );

export function register(app: FastifyInstance) {
  app.get('/challenges', async (req) => {
    const a = await actor(req);
    return (await list(a.tenant, a.member, false, a.role === 'organizer')).rows;
  });
  app.get('/internal/joined', async (req) => {
    internal(req);
    const a = scopeQuery.parse(req.query);
    return (await list(a.tenant, a.member, true)).rows;
  });
  app.get('/challenges/:id/cohort-access', async (req) => {
    const a = await actor(req);
    const { id } = z.object({ id: ref }).parse(req.params);
    const { rows } = await db().query<{ participants: number }>(
      `SELECT count(p.member)::int AS participants
       FROM challenge.challenges c LEFT JOIN challenge.participation p
       ON (p.tenant,p.challenge)=(c.tenant,c.id)
       WHERE c.tenant=$1 AND c.id=$2 AND
       (c.visibility='public' OR $4::boolean OR EXISTS (
         SELECT 1 FROM challenge.participation m
         WHERE m.tenant=c.tenant AND m.challenge=c.id AND m.member=$3
       ))
       GROUP BY c.id`,
      [a.tenant, id, a.member, a.role === 'organizer'],
    );
    if (!rows[0]) throw new Fault(404, 'Challenge is unavailable.');
    return rows[0];
  });
  app.post('/challenges', async (req, reply) => {
    const a = await actor(req);
    if (a.role !== 'organizer') throw new Fault(403, 'Organizer access is required.');
    const x = z
      .object({
        name: z.string().trim().min(2).max(90),
        visibility: z.enum(['public', 'private']),
        zone: z.string().refine(validZone),
        starts: z.iso.date(),
        ends: z.iso.date(),
        minutes: z.number().int().min(1).max(1440),
      })
      .refine((x) => x.starts <= x.ends)
      .parse(req.body);
    const id = randomUUID();
    await db().query('INSERT INTO challenge.challenges VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
      a.tenant,
      id,
      x.name,
      x.visibility,
      x.zone,
      x.starts,
      x.ends,
      x.minutes,
    ]);
    return reply.code(201).send({ id });
  });
  app.post('/challenges/:id/invite', async (req, reply) => {
    const a = await actor(req);
    if (a.role !== 'organizer') throw new Fault(403, 'Organizer access is required.');
    const { id } = z.object({ id: ref }).parse(req.params);
    const { email } = z.object({ email: z.email() }).parse(req.body);
    const member = await serviceCall<{ id: string }>(
      'user',
      `/internal/member?${new URLSearchParams({ tenant: a.tenant, email })}`,
    );
    const r = await db().query(
      `INSERT INTO challenge.invites (tenant,id,challenge,member,expires_at)
      SELECT tenant,$3,id,$4,now()+interval '7 days' FROM challenge.challenges WHERE tenant=$1 AND id=$2 RETURNING id`,
      [a.tenant, id, randomUUID(), member.id],
    );
    if (!r.rows[0]) throw new Fault(404, 'Challenge is unavailable.');
    return reply.code(201).send(r.rows[0]);
  });
  for (const path of ['/challenges/:id/join', '/challenge-invites/:id/accept']) {
    const invite = path.includes('invites');
    app.post(path, async (req) => {
      const a = await actor(req);
      const { id } = z.object({ id: ref }).parse(req.params);
      return transaction(async (client) => {
        await lock(client, 'challenge-join', a.tenant, a.member);
        const r = invite
          ? await client.query<{ id: string }>(
              `SELECT c.id FROM challenge.invites i JOIN challenge.challenges c ON (i.tenant,i.challenge)=(c.tenant,c.id)
            WHERE i.tenant=$1 AND i.id=$2 AND i.member=$3 AND (i.expires_at>now() OR i.accepted_at IS NOT NULL)
            AND (i.accepted_at IS NOT NULL OR c.ends>=((now() AT TIME ZONE c.zone)::date)) FOR UPDATE OF i`,
              [a.tenant, id, a.member],
            )
          : await client.query<{ id: string }>(
              `SELECT id FROM challenge.challenges WHERE tenant=$1 AND id=$2 AND visibility='public'
            AND ends>=((now() AT TIME ZONE zone)::date)`,
              [a.tenant, id],
            );
        const challenge = r.rows[0]?.id;
        if (!challenge)
          throw new Fault(
            404,
            invite ? 'Invitation is unavailable or expired.' : 'Challenge is unavailable.',
          );
        const joined = await client.query(
          `INSERT INTO challenge.participation VALUES ($1,$2,$3,now())
          ON CONFLICT DO NOTHING RETURNING joined_at`,
          [a.tenant, challenge, a.member],
        );
        if (invite)
          await client.query(
            'UPDATE challenge.invites SET accepted_at=COALESCE(accepted_at,now()) WHERE tenant=$1 AND id=$2 AND member=$3',
            [a.tenant, id, a.member],
          );
        if (joined.rowCount)
          await append(client, 'challenge', 'ChallengeMembershipChanged.v1', a, {
            challengeId: challenge,
          });
        return { challenge, joined: true };
      });
    });
  }
}
