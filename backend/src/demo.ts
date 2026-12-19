import { randomUUID } from 'node:crypto';
import { signature, type providerBody } from './integration.js';
import type { z } from 'zod';

const [action, ...args] = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const index = args.indexOf(`--${name}`);
  return index < 0 ? fallback : args[index + 1];
};
const account = flag('account');
const scenario = flag('scenario', 'success');
if (
  action !== 'partner' ||
  !account ||
  !['success', 'duplicate', 'correction', 'delete', 'invalid-signature'].includes(scenario ?? '')
) {
  console.error(
    'Usage: partner --account ACCOUNT --scenario success|duplicate|correction|delete|invalid-signature [--activity ID]',
  );
  process.exit(2);
}

const activityId = flag('activity', randomUUID())!;
const payload: z.infer<typeof providerBody> = {
  account,
  activityId,
  deliveryId: randomUUID(),
  revision: 1,
  operation: 'upsert',
  occurredAt: new Date().toISOString(),
  durationMinutes: 35,
};
async function send(value: typeof payload, invalid = false) {
  const raw = JSON.stringify(value),
    timestamp = String(Math.floor(Date.now() / 1000));
  const endpoint = process.env.INTEGRATION_URL ?? 'http://integration:8080';
  const response = await fetch(`${endpoint}/webhooks/simulated-wearable`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-habitloop-timestamp': timestamp,
      'x-habitloop-signature': invalid ? 'invalid' : signature(raw, timestamp),
    },
    body: raw,
    signal: AbortSignal.timeout(6000),
  });
  console.log(`${response.status} ${await response.text()}`);
  if (invalid ? response.status !== 401 : !response.ok) process.exitCode = 1;
}
console.log(`Provider activity: ${activityId}`);
await send(payload, scenario === 'invalid-signature');
if (scenario === 'duplicate') await send(payload);
if (scenario === 'correction' || scenario === 'delete')
  await send({
    ...payload,
    deliveryId: randomUUID(),
    revision: 2,
    durationMinutes: 12,
    operation: scenario === 'delete' ? 'delete' : 'upsert',
  });
