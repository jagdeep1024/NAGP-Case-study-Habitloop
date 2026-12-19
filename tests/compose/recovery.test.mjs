import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const compose = async (...args) => (await run('docker', ['compose', ...args])).stdout;
const request = async (service, path, body, access, key) => {
  const script = `
    const response = await fetch(${JSON.stringify('http://' + service + ':8080' + path)}, {
      method: ${JSON.stringify(body === undefined ? 'GET' : 'POST')},
      headers: ${JSON.stringify({
        'x-habitloop-internal': 'habitloop-local-private-channel-v1',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(access ? { authorization: 'Bearer ' + access } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      })},
      body: ${JSON.stringify(body === undefined ? undefined : JSON.stringify(body))}
    });
    console.log(JSON.stringify({ status: response.status, data: await response.json() }));
  `;
  return JSON.parse(await compose('exec', '-T', 'web', 'node', '--input-type=module', '-e', script));
};
const login = async (email) => {
  const { status, data } = await request('user', '/login', { email, password: 'habitloop-demo' });
  assert.equal(status, 200);
  const session = await request('user', '/session', { session: data.session });
  assert.equal(session.status, 200);
  return session.data.access;
};
const waitFor = async (check) => {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if (await check()) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.fail('Projection did not converge.');
};

test('cohort access, queued projection recovery and durable restart', { timeout: 180_000 }, async () => {
  const mira = await login('mira@habitloop.test');
  const zoe = await login('zoe@habitloop.test');
  assert.equal((await request('analytics', '/challenges/walking-30/cohort', undefined, zoe)).status, 404);
  assert.equal((await request('analytics', '/challenges/walking-30/cohort', undefined, mira)).status, 200);
  const created = await request('activity', '/habits', {
    name: 'Recovery walk ' + randomUUID().slice(0, 8),
    zone: 'Asia/Kolkata', minutes: 30, days: [1,2,3,4,5,6,7], preferredTime: '07:15',
  }, mira);
  assert.equal(created.status, 201);
  const id = created.data.id;
  const key = randomUUID();
  await compose('stop', 'analytics');
  let log;
  try {
    const saved = await request('activity', '/habits/' + id + '/completions', { durationMinutes: 35 }, mira, key);
    assert.equal(saved.status, 201);
    log = saved.data.id;
    const duplicate = await request('activity', '/habits/' + id + '/completions', { durationMinutes: 35 }, mira, key);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.id, log);
    const conflict = await request('activity', '/habits/' + id + '/completions', { durationMinutes: 36 }, mira, key);
    assert.equal(conflict.status, 409);
  } finally {
    await compose('start', 'analytics');
  }
  await waitFor(async () => {
    const fresh = await request('analytics', '/summary', undefined, await login('mira@habitloop.test'));
    return fresh.data.activityIds?.includes(log);
  });
  await compose('down');
  await compose('up', '--wait');
  const renewed = await login('mira@habitloop.test');
  const snapshot = await request('activity', '/habits', undefined, renewed);
  assert.ok(snapshot.data.logs.some(item => item.id === log));
  const summary = await request('analytics', '/summary', undefined, renewed);
  assert.ok(summary.data.activityIds.includes(log));
});
