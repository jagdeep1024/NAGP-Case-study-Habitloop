import { createHmac, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  actor,
  aws,
  db,
  equals,
  Fault,
  hash,
  internal,
  lock,
  opaque,
  ref,
  scopeQuery,
  serviceCall,
  subjectPath,
  transaction,
  webhookKey,
} from './core.js';
import { append, type Event } from './events.js';
import type { Snapshot } from './activity.js';

export const providerBody = z.object({
  account: ref,
  deliveryId: ref,
  activityId: ref,
  revision: z.number().int().positive(),
  operation: z.enum(['upsert', 'delete']),
  occurredAt: z.iso.datetime({ offset: true }),
  durationMinutes: z.number().int().min(1).max(1440),
});
type Connection = {
  tenant: string;
  member: string;
  habit: string;
  id: string;
  provider_account: string;
  active: boolean;
  last_sync: string | null;
};
export const signature = (body: string, timestamp: string) =>
  createHmac('sha256', webhookKey()).update(`${timestamp}.${body}`).digest('hex');
const enabled = () => !aws || process.env.ENABLE_SIMULATED_PROVIDER === 'true';

export function register(app: FastifyInstance) {
  app.get('/partner-connections', async (req) => {
    const a = await actor(req);
    const r = await db().query<Connection>(
      `SELECT * FROM integration.connections WHERE tenant=$1 AND member=$2 AND active`,
      [a.tenant, a.member],
    );
    return { connection: r.rows[0] ?? null, enabled: enabled() };
  });
  app.post('/partner-connections/simulated-wearable/link', async (req) => {
    if (!enabled()) throw new Fault(404, 'Integration is unavailable.');
    const a = await actor(req);
    const { habit } = z.object({ habit: ref }).parse(req.body);
    const snapshot = await serviceCall<Snapshot>('activity', subjectPath('/internal/snapshot', a));
    if (!snapshot.habits.some((item) => item.id === habit))
      throw new Fault(404, 'Habit is unavailable.');
    const state = opaque();
    await db().query(
      "INSERT INTO integration.links (state_hash,tenant,member,habit,expires_at,session_key) VALUES ($1,$2,$3,$4,now()+interval '10 minutes',$5)",
      [hash(state), a.tenant, a.member, habit, a.sessionKey],
    );
    return { consentUrl: `/integrations/consent?state=${encodeURIComponent(state)}` };
  });
  app.post('/partner-connections/simulated-wearable/approve', async (req) => {
    const a = await actor(req);
    const { state } = z.object({ state: ref }).parse(req.body);
    return transaction(async (client) => {
      await lock(client, 'connection', a.tenant, a.member);
      const r = await client.query<{ habit: string }>(
        `UPDATE integration.links SET used_at=now()
        WHERE state_hash=$1 AND tenant=$2 AND member=$3 AND expires_at>now() AND used_at IS NULL AND session_key=$4 RETURNING habit`,
        [hash(state), a.tenant, a.member, a.sessionKey],
      );
      if (!r.rows[0]) throw new Fault(422, 'Start a new connection request.');
      await client.query(
        'UPDATE integration.connections SET active=false WHERE tenant=$1 AND member=$2 AND active',
        [a.tenant, a.member],
      );
      const id = randomUUID(),
        account = opaque();
      return (
        await client.query<Connection>(
          `INSERT INTO integration.connections (tenant,member,habit,id,provider_account)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [a.tenant, a.member, r.rows[0].habit, id, account],
        )
      ).rows[0];
    });
  });
  app.post('/partner-connections/disconnect', async (req) => {
    const a = await actor(req);
    await db().query(
      'UPDATE integration.connections SET active=false WHERE tenant=$1 AND member=$2 AND active',
      [a.tenant, a.member],
    );
    return { connected: false };
  });
  app.get('/internal/connections/:id', async (req) => {
    internal(req);
    const { id } = z.object({ id: ref }).parse(req.params);
    const a = scopeQuery.parse(req.query);
    const r = await db().query(
      'SELECT active,habit FROM integration.connections WHERE tenant=$1 AND member=$2 AND id=$3',
      [a.tenant, a.member, id],
    );
    return r.rows[0] ?? { active: false, habit: null };
  });
  app.register(async (webhooks) => {
    webhooks.removeContentTypeParser('application/json');
    webhooks.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: 16_384 },
      (_req, body, done) => done(null, body),
    );
    webhooks.post('/webhooks/simulated-wearable', async (req, reply) => {
      if (!enabled()) throw new Fault(404, 'Integration is unavailable.');
      const timestamp = req.headers['x-habitloop-timestamp'];
      const signed = req.headers['x-habitloop-signature'];
      const raw = req.body;
      if (
        typeof raw !== 'string' ||
        typeof timestamp !== 'string' ||
        typeof signed !== 'string' ||
        !/^\d{10}$/.test(timestamp) ||
        Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
        !equals(signature(raw, timestamp), signed)
      )
        throw new Fault(401, 'Invalid provider signature.');
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Fault(400, 'Invalid JSON.');
      }
      const input = providerBody.parse(parsed);
      if (new Date(input.occurredAt).getTime() > Date.now() + 300_000)
        throw new Fault(422, 'Invalid activity time.');
      const result = await transaction(async (client) => {
        const selected = (
          await client.query<Connection>(
            'SELECT * FROM integration.connections WHERE provider_account=$1 AND active FOR UPDATE',
            [input.account],
          )
        ).rows[0];
        if (!selected) throw new Fault(404, 'Connection is unavailable.');
        const digest = hash(JSON.stringify(input));
        const r = await client.query(
          `INSERT INTO integration.receipts (tenant,member,connection,id,payload,payload_hash,received_at)
          VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT DO NOTHING RETURNING id`,
          [selected.tenant, selected.member, selected.id, input.deliveryId, input, digest],
        );
        if (!r.rowCount) {
          const prior = (
            await client.query<{ payload_hash: string }>(
              `SELECT payload_hash FROM integration.receipts
            WHERE tenant=$1 AND member=$2 AND connection=$3 AND id=$4`,
              [selected.tenant, selected.member, selected.id, input.deliveryId],
            )
          ).rows[0];
          if (prior?.payload_hash !== digest)
            throw new Fault(409, 'Delivery ID already belongs to another notification.');
          return { received: true, duplicate: true };
        }
        await append(client, 'integration', 'PartnerActivityReceived.v1', selected, {
          receipt: input.deliveryId,
          connection: selected.id,
        });
        return { received: true, duplicate: false };
      });
      return reply.code(result.duplicate ? 200 : 202).send(result);
    });
  });
}

export async function normalize(event: Event) {
  const { receipt, connection } = z.object({ receipt: ref, connection: ref }).parse(event.detail);
  await transaction(async (client) => {
    const record = (
      await client.query<{
        payload: unknown;
        received_at: Date;
        processed_at: Date | null;
        active: boolean;
        habit: string;
      }>(
        `
      SELECT r.payload,r.received_at,r.processed_at,c.active,c.habit FROM integration.receipts r
      JOIN integration.connections c ON (r.tenant,r.member,r.connection)=(c.tenant,c.member,c.id)
      WHERE r.tenant=$1 AND r.member=$2 AND r.connection=$3 AND r.id=$4 FOR UPDATE OF r,c`,
        [event.tenant, event.member, connection, receipt],
      )
    ).rows[0];
    if (!record || record.processed_at) return;
    if (record.active) {
      const input = providerBody.parse(record.payload);
      await append(
        client,
        'integration',
        'PartnerActivityNormalized.v1',
        event,
        {
          connection,
          habit: record.habit,
          providerActivity: input.activityId,
          revision: input.revision,
          operation: input.operation,
          occurredAt: input.occurredAt,
          durationMinutes: input.durationMinutes,
          receivedAt: record.received_at.toISOString(),
        },
        event.correlationId,
      );
      await client.query(
        'UPDATE integration.connections SET last_sync=now() WHERE tenant=$1 AND member=$2 AND id=$3',
        [event.tenant, event.member, connection],
      );
    }
    await client.query(
      `UPDATE integration.receipts SET processed_at=now() WHERE tenant=$1 AND member=$2 AND connection=$3 AND id=$4`,
      [event.tenant, event.member, connection, receipt],
    );
  });
}
