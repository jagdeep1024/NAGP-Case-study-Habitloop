import { randomUUID } from 'node:crypto';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { PgBoss } from 'pg-boss';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { aws, setting, transaction } from './core.js';

export const routes = {
  'PartnerActivityReceived.v1': 'normalize',
  'PartnerActivityNormalized.v1': 'activity',
  'ActivityRecorded.v1': 'analytics',
  'ActivityCorrected.v1': 'analytics',
  'OccurrenceMissed.v1': 'analytics',
  'HabitChanged.v1': 'analytics',
  'ChallengeMembershipChanged.v1': 'analytics',
} as const;
export const eventSchema = z.object({
  id: z.string(),
  type: z.enum(Object.keys(routes) as [keyof typeof routes, ...(keyof typeof routes)[]]),
  schemaVersion: z.literal(1),
  tenant: z.string(),
  member: z.string(),
  correlationId: z.string(),
  createdAt: z.iso.datetime(),
  detail: z.record(z.string(), z.unknown()),
});
export type Event = z.infer<typeof eventSchema>;
type Queue = (typeof routes)[keyof typeof routes];
type Outbox = 'activity' | 'challenge' | 'integration';

export async function append(
  client: PoolClient,
  owner: Outbox,
  type: Event['type'],
  subject: Pick<Event, 'tenant' | 'member'>,
  detail: Event['detail'],
  correlationId: string = randomUUID(),
) {
  const id = randomUUID();
  const event: Event = {
    id,
    type,
    schemaVersion: 1,
    tenant: subject.tenant,
    member: subject.member,
    correlationId,
    detail,
    createdAt: new Date().toISOString(),
  };
  await client.query(`INSERT INTO ${owner}.outbox (id,event) VALUES ($1,$2)`, [id, event]);
  return id;
}

let jobSystem: PgBoss | undefined;
let cloudBus: EventBridgeClient | undefined;
let cloudQueue: SQSClient | undefined;
let stopping = false;
export async function startTransport(initialize = false) {
  if (aws) return;
  const boss = new PgBoss({
    connectionString: setting('JOB_DATABASE_URL', 'postgresql://habitloop_jobs:habitloop@postgres:5432/habitloop'),
    migrate: initialize,
    createSchema: initialize,
  });
  boss.on('error', (error) => console.error('queue transport', error.message));
  jobSystem = boss;
  await boss.start();
  if (!initialize) return;
  for (const queue of ['normalize', 'activity', 'analytics']) {
    await boss.createQueue(`${queue}-failed`);
    await boss.createQueue(queue, {
      deadLetter: `${queue}-failed`,
      retryLimit: 3,
      retryDelay: 2,
      retryBackoff: true,
    });
  }
}
export async function stopTransport() {
  stopping = true;
  await jobSystem?.stop();
  cloudQueue?.destroy();
  cloudBus?.destroy();
}
async function publish(event: Event) {
  if (!aws) {
    if (!jobSystem) throw new Error('Local queues are unavailable');
    await jobSystem.send(routes[event.type], event);
    return;
  }
  cloudBus ??= new EventBridgeClient({});
  const result = await cloudBus.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: setting('EVENT_BUS_NAME'),
          Source: 'habitloop',
          DetailType: event.type,
          Detail: JSON.stringify(event),
        },
      ],
    }),
  );
  if (result.FailedEntryCount || !result.Entries?.[0]?.EventId)
    throw new Error('EventBridge rejected an outbox event');
}

export function outbox(owner: Outbox, log: (error: unknown) => void) {
  let busy = false;
  return setInterval(async () => {
    if (stopping || busy) return;
    busy = true;
    try {
      await transaction(async (client) => {
        const rows = await client.query<{ id: string; event: Event }>(
          `SELECT id,event FROM ${owner}.outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
        );
        for (const row of rows.rows) {
          await publish(eventSchema.parse(row.event));
          console.info(JSON.stringify({ message: 'event-published', type: row.event.type, eventId: row.id, correlationId: row.event.correlationId }));
          await client.query(`UPDATE ${owner}.outbox SET published_at=now() WHERE id=$1`, [row.id]);
        }
      });
    } catch (error) {
      log(error);
    } finally {
      busy = false;
    }
  }, 600);
}

export async function consume(queue: Queue, handler: (event: Event) => Promise<void>) {
  if (!aws) {
    if (!jobSystem) throw new Error('Local queues are unavailable');
    await jobSystem.work<Event>(queue, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
      const event = eventSchema.parse(job.data);
      await handler(event);
      console.info(JSON.stringify({ message: 'event-processed', queue, type: event.type, eventId: event.id, correlationId: event.correlationId }));
    });
    return;
  }
  const queueUrl = setting(`${queue.toUpperCase()}_QUEUE_URL`);
  const sqs = (cloudQueue ??= new SQSClient({}));
  void (async () => {
    while (!stopping) {
      try {
        const result = await sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            WaitTimeSeconds: 10,
            MaxNumberOfMessages: 1,
            VisibilityTimeout: 45,
          }),
        );
        for (const message of result.Messages ?? []) {
          const envelope = JSON.parse(message.Body ?? '{}');
          const event = eventSchema.parse(envelope.detail);
          await handler(event);
          console.info(JSON.stringify({ message: 'event-processed', queue, type: event.type, eventId: event.id, correlationId: event.correlationId }));
          await sqs.send(
            new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
          );
        }
      } catch (error) {
        if (!stopping) {
          console.error('queue processing', {
            queue,
            cause: error instanceof Error ? error.message : String(error),
          });
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }
  })();
}
