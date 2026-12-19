import { test, expect } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const actionHeaders = (url: string) => ({
  origin: new URL(url).origin,
  accept: 'application/json',
  'x-sveltekit-action': 'true',
});

test('walking challenge, simulated sync and recommendation', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('mira@habitloop.test');
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const name = `Test walk ${randomUUID().slice(0, 8)}`;
  await page.getByLabel('Habit name').fill(name);
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page.getByText('Habit created.')).toBeVisible();

  await page.getByRole('link', { name: 'Challenges', exact: true }).click();
  const challenge = page.locator('hl-challenge').filter({ hasText: 'Northside 30-Day Walk' });
  await expect(challenge).toBeVisible();
  const invite = challenge.getByRole('button', { name: 'Accept invite' });
  if (await invite.isVisible()) await invite.click();
  await expect(challenge.getByText('Joined', { exact: true })).toBeVisible();
  await expect(challenge.getByText(/1 participants/)).toBeVisible();

  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  const habit = page.locator('hl-summary').filter({ hasText: name });
  await expect(habit.getByText('Pending', { exact: true })).toBeVisible();
  await habit.getByRole('button', { name: 'Mark as missed' }).click();
  await expect(habit.getByText('Missed', { exact: true })).toBeVisible();
  await habit.getByRole('button', { name: 'Mark done' }).click();
  await expect(habit.getByText('Completed', { exact: true })).toBeVisible();
  await expect(page.getByText('Walk saved.', { exact: true })).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.getByRole('button', { name: 'Refresh progress' }).click();
        return page.getByText('1 day credited', { exact: true }).count();
      },
      { timeout: 25_000 },
    )
    .toBe(1);

  await page.goto('/integrations');
  await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('heading', { name: 'Simulated wearable' })).toBeVisible();
  const habitSelector = page.getByLabel('Import walks to');
  const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
  if (await disconnect.isVisible()) {
    await disconnect.click();
    await expect(disconnect).toBeHidden();
  }
  await expect(habitSelector).toBeVisible();
  await habitSelector.selectOption({ label: name });
  await page.getByRole('button', { name: 'Connect wearable' }).click();
  await page.getByRole('button', { name: 'Allow walking activity' }).click();
  const account = (await page.locator('pre').textContent())?.match(/--account (\S+)/)?.[1];
  expect(account).toBeTruthy();
  if (process.env.INTEGRATION_TEST_URL) {
    const message = JSON.stringify({
      account,
      deliveryId: randomUUID(),
      activityId: randomUUID(),
      revision: 1,
      operation: 'upsert',
      occurredAt: new Date().toISOString(),
      durationMinutes: 35,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const makeSignature = (secret: string) =>
      createHmac('sha256', secret).update(`${timestamp}.${message}`).digest('hex');
    const deliver = (signature: string) =>
      fetch(process.env.INTEGRATION_TEST_URL + '/webhooks/simulated-wearable', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-habitloop-timestamp': timestamp,
          'x-habitloop-signature': signature,
        },
        body: message,
      });
    expect((await deliver('invalid')).status).toBe(401);
    expect((await deliver(makeSignature('habitloop-local-simulated-provider-v1'))).status).toBe(202);
    const duplicate = await deliver(makeSignature('habitloop-local-simulated-provider-v1'));
    expect(await duplicate.json()).toEqual({ received: true, duplicate: true });
  } else {
    await run('docker', [
      'compose',
      'run',
      '--rm',
      'demo',
      'partner',
      '--account',
      account!,
      '--scenario',
      'duplicate',
    ]);
    const invalid = await run('docker', [
      'compose', 'run', '--rm', 'demo', 'partner', '--account', account!, '--scenario', 'invalid-signature',
    ]);
    expect(invalid.stdout).toContain('401');
  }
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect
    .poll(
      async () => {
        await page.getByRole('button', { name: 'Refresh progress' }).click();
        return page.getByText(/· wearable/).count();
      },
      { timeout: 25_000 },
    )
    .toBeGreaterThan(0);
  await expect(page.getByText('1 day credited', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Recommendations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Try 07:15' })).toBeVisible();
  const recId = await page.locator('input[name=id]').inputValue();
  const stale = await page.request.post('/recommendations?/suggest', {
    headers: actionHeaders(page.url()),
    form: { id: recId, version: '99', decision: 'apply' },
  });
  expect(await stale.json()).toMatchObject({ type: 'failure', status: 409 });
  await page.getByRole('button', { name: 'Apply suggestion' }).click();
  await expect(page.getByText('Schedule updated. The new schedule starts tomorrow.')).toBeVisible();
});

test('registration, missed validation and wearable corrections restore day status', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Demo reviewer');
  await page.getByLabel('Email').fill(`demo-${randomUUID()}@habitloop.test`);
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Community name').fill('Review community');
  await page.getByLabel('Time zone').fill('Asia/Kolkata');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByLabel('Habit name').fill('Review walk');
  await page.getByRole('button', { name: 'Create habit' }).click();
  const habit = page.locator('hl-summary').filter({ hasText: 'Review walk' });
  await expect(habit.getByText('Pending', { exact: true })).toBeVisible();
  const missed = habit.locator('form[action="?/missed"]');
  const id = await missed.locator('[name=habit]').inputValue();
  const date = await missed.locator('[name=date]').inputValue();
  const version = await missed.locator('[name=version]').inputValue();
  const submit = (values: { date: string; version: string; habit: string }) =>
    page.request.post('/dashboard?/missed', {
      headers: actionHeaders(page.url()), form: values,
    }).then(r => r.json());
  expect(await submit({ habit: id, date: '2099-01-01', version })).toMatchObject({ type: 'failure', status: 422 });
  expect(await submit({ habit: id, date, version: '99' })).toMatchObject({ type: 'failure', status: 409 });
  expect(await submit({ habit: 'demo-walk', date, version })).toMatchObject({ type: 'failure', status: 404 });
  expect(await submit({ habit: id, date, version })).toMatchObject({ type: 'success' });
  expect(await submit({ habit: id, date, version })).toMatchObject({ type: 'success' });
  await page.reload();
  await expect(habit.getByText('Missed', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Integrations', exact: true }).click();
  await page.getByLabel('Import walks to').selectOption({ label: 'Review walk' });
  await page.getByRole('button', { name: 'Connect wearable' }).click();
  await page.getByRole('button', { name: 'Allow walking activity' }).click();
  const account = (await page.locator('pre').textContent())?.match(/--account (\S+)/)?.[1];
  expect(account).toBeTruthy();
  const activityId = randomUUID();
  const deliver = async (revision: number, durationMinutes: number, operation = 'upsert') => {
    const body = JSON.stringify({
      account, deliveryId: randomUUID(), activityId, revision, operation,
      occurredAt: new Date().toISOString(), durationMinutes,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', 'habitloop-local-simulated-provider-v1')
      .update(`${timestamp}.${body}`).digest('hex');
    const headers = { 'content-type': 'application/json', 'x-habitloop-timestamp': timestamp, 'x-habitloop-signature': signature };
    if (process.env.INTEGRATION_TEST_URL) {
      const r = await fetch(process.env.INTEGRATION_TEST_URL + '/webhooks/simulated-wearable', { method: 'POST', headers, body });
      expect(r.status).toBe(202);
    } else {
      const script = `fetch('http://integration:8080/webhooks/simulated-wearable',{method:'POST', headers:${JSON.stringify(headers)},body:${JSON.stringify(body)}}).then(r=>console.log(r.status))`;
      const result = await run('docker', ['compose', 'exec', '-T', 'web', 'node', '-e', script]);
      expect(result.stdout.trim()).toBe('202');
    }
  };
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  const expectStatus = async (status: string) => {
    await expect.poll(async () => {
      await page.reload();
      return habit.getByText(status, { exact: true }).count();
    }, { timeout: 25_000 }).toBe(1);
  };
  await deliver(1, 35);
  await expectStatus('Completed');
  await deliver(2, 12);
  await expectStatus('Missed');
  await deliver(3, 35);
  await expectStatus('Completed');
  await deliver(4, 35, 'delete');
  await expectStatus('Missed');
});

test('organizer community code enrolls a new member who can join a community challenge', async ({ page }) => {
  const email = `invite-${randomUUID()}@habitloop.test`;
  await page.goto('/login');
  await page.getByLabel('Email').fill('mira@habitloop.test');
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Challenges', exact: true }).click();
  await page.getByRole('button', { name: 'Generate community invitation code' }).click();
  const code = (await page.getByRole('status').textContent())?.match(/: ([A-Za-z0-9_-]{40,})$/)?.[1];
  expect(code).toBeTruthy();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Create an account' })).toBeVisible();

  await page.goto('/login');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Invited member');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Community invitation code').fill(code!);
  await page.getByLabel('Community invite zone').fill('Asia/Kolkata');
  await page.getByRole('button', { name: 'Join community' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('link', { name: 'Challenges', exact: true }).click();
  const openChallenge = page.locator('hl-challenge').filter({ hasText: 'Northside Walking Club' });
  await openChallenge.getByRole('button', { name: 'Join challenge' }).click();
  await expect(openChallenge.getByText('Joined', { exact: true })).toBeVisible();
});

test('tenant discovery and invite actions are scoped', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('zoe@habitloop.test');
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Riverside Runners' })).toBeVisible();
  await page.getByRole('link', { name: 'Challenges', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'River Trail Challenge' })).toBeVisible();
  await expect(page.getByText('Northside 30-Day Walk')).toHaveCount(0);
  const result = await page.request.post('/challenges?/join', {
    headers: actionHeaders(page.url()),
    form: { invite: 'walk-invite', challenge: '' },
  });
  expect(await result.json()).toMatchObject({ type: 'failure', status: 404 });
});

test('an expired invitation stays unavailable to its intended member', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('mira@habitloop.test');
  await page.getByLabel('Password').fill('habitloop-demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const result = await page.request.post('/challenges?/join', {
    headers: actionHeaders(page.url()),
    form: { invite: 'expired-invite', challenge: '' },
  });
  const action = await result.json();
  expect(action).toMatchObject({ type: 'failure', status: 404 });
  expect(action.data).toContain('Invitation is unavailable or expired.');
});
