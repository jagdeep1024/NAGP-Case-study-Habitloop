import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import {
  aws,
  actor,
  checkPassword,
  db,
  Fault,
  hash,
  internal,
  opaque,
  passwordHash,
  setting,
  token,
  tokenPublicJwk,
  transaction,
  type Scope,
} from './core.js';
import { validZone } from './calendar.js';

const email = z
  .email()
  .max(180)
  .transform((value) => value.toLowerCase());
const sessionBody = z.object({ session: z.string().min(32) });
const zone = z.string().refine(validZone, 'Choose a valid IANA time zone');
type Session = { member: string; tenant: string | null; name: string; email: string; zone: string };
const localCredentials = z.object({ email, password: z.string().min(8).max(160) });

async function createSession(id: string) {
  const session = opaque();
  await db().query(
    `INSERT INTO identity.sessions (token_hash,member,tenant,expires_at)
    VALUES ($1,$2,(SELECT tenant FROM identity.memberships WHERE member=$2 ORDER BY tenant LIMIT 1),now()+interval '12 hours')`,
    [hash(session), id],
  );
  return { session };
}

async function readSession(session: string): Promise<Session> {
  const result = await db().query<Session>(
    `SELECT s.member,s.tenant,p.name,p.email,p.zone FROM identity.sessions s
    JOIN identity.people p ON p.id=s.member WHERE s.token_hash=$1 AND s.expires_at>now()`,
    [hash(session)],
  );
  if (!result.rows[0]) throw new Fault(401, 'Sign in again.');
  return result.rows[0];
}

export function register(app: FastifyInstance) {
  app.get('/internal/token-key', async (req) => {
    internal(req);
    return { publicKey: { ...tokenPublicJwk(), alg: 'EdDSA', use: 'sig' } };
  });
  app.post('/register', async (req, reply) => {
    internal(req);
    if (aws) throw new Fault(404, 'Use the managed sign-in page.');
    const input = localCredentials.extend({ name: z.string().trim().min(2).max(70) }).parse(req.body);
    const id = randomUUID();
    const r = await db().query(
      `INSERT INTO identity.people (id,email,name,password_hash) VALUES ($1,$2,$3,$4)
      ON CONFLICT (email) DO NOTHING RETURNING id`,
      [id, input.email, input.name, passwordHash(input.password)],
    );
    if (!r.rowCount) throw new Fault(409, 'That email already has an account.');
    return reply.code(201).send(await createSession(id));
  });
  app.post('/login', async (req) => {
    internal(req);
    if (aws) throw new Fault(404, 'Use the managed sign-in page.');
    const input = localCredentials.parse(req.body);
    const account = (
      await db().query<{ id: string; password_hash: string }>(
        `SELECT id,password_hash FROM identity.people
      WHERE email=$1 AND password_hash IS NOT NULL`,
        [input.email],
      )
    ).rows[0];
    if (!account || !checkPassword(input.password, account.password_hash))
      throw new Fault(401, 'Email or password is incorrect.');
    return createSession(account.id);
  });
  app.post('/oidc', async (req) => {
    internal(req);
    if (!aws) throw new Fault(404, 'Managed sign-in is unavailable locally.');
    const { code, verifier, nonce } = z
      .object({ code: z.string().min(1), verifier: z.string().min(43), nonce: z.string().min(16) })
      .parse(req.body);
    const domain = setting('COGNITO_DOMAIN');
    const clientId = setting('COGNITO_CLIENT_ID');
    const issuer = setting('COGNITO_ISSUER');
    const response = await fetch(`${domain}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: `${setting('PUBLIC_ORIGIN')}/auth/callback`,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Fault(401, 'Sign-in could not be completed.');
    const { id_token } = (await response.json()) as { id_token: string };
    const { payload } = await jwtVerify(
      id_token,
      createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)),
      { issuer, audience: clientId, algorithms: ['RS256'] },
    ).catch(() => {
      throw new Fault(401, 'Sign-in token is invalid.');
    });
    if (
      !payload.sub ||
      payload.nonce !== nonce ||
      payload.token_use !== 'id' ||
      payload.email_verified !== true
    )
      throw new Fault(401, 'A verified identity is required.');
    const address = email.parse(payload.email);
    const r = await db().query<{ id: string }>(
      `INSERT INTO identity.people (id,email,name,oidc_subject)
      VALUES ($1,$2,$3,$4) ON CONFLICT (oidc_subject) DO UPDATE SET name=excluded.name RETURNING id`,
      [randomUUID(), address, String(payload.name ?? address.split('@')[0]).slice(0, 70), payload.sub],
    );
    return createSession(r.rows[0].id);
  });
  app.post('/session', async (req) => {
    internal(req);
    const { session } = sessionBody.parse(req.body);
    const person = await readSession(session);
    const tenants = (
      await db().query<{ id: string; name: string; role: Scope['role'] }>(
        `SELECT t.id,t.name,m.role FROM identity.memberships m
      JOIN identity.tenants t ON t.id=m.tenant WHERE m.member=$1 ORDER BY t.name LIMIT 100`,
        [person.member],
      )
    ).rows;
    const active = tenants.find((item) => item.id === person.tenant);
    return {
      person,
      tenants,
      active,
      access: active
        ? await token({
            member: person.member,
            tenant: active.id,
            role: active.role,
            sessionKey: hash(session),
          })
        : null,
    };
  });
  app.post('/onboarding', async (req) => {
    internal(req);
    const input = sessionBody
      .extend({
        tenant: z.string().max(140).optional(),
        invite: z.string().min(32).max(64).optional(),
        community: z.string().trim().min(2).max(70).optional(),
        zone,
      })
      .parse(req.body);
    if (input.invite && (input.tenant || input.community))
      throw new Fault(422, 'Choose either a community invitation or community setup.');
    const person = await readSession(input.session);
    const tenant = await transaction(async (client) => {
      let choice = input.tenant;
      if (input.invite) {
        const invite = await client.query<{ tenant: string }>(
          `SELECT tenant FROM identity.community_invites WHERE token_hash=$1 AND accepted_at IS NULL AND expires_at>now() FOR UPDATE`,
          [hash(input.invite)],
        );
        if (!invite.rowCount) throw new Fault(404, 'Community invitation is unavailable or expired.');
        choice = invite.rows[0].tenant;
        await client.query(
          `INSERT INTO identity.memberships (tenant,member,role) VALUES ($1,$2,'member') ON CONFLICT (tenant,member) DO NOTHING`,
          [choice, person.member],
        );
        await client.query(
          `UPDATE identity.community_invites SET accepted_by=$2,accepted_at=now() WHERE token_hash=$1`,
          [hash(input.invite), person.member],
        );
      }
      if (input.community) {
        choice = randomUUID();
        await client.query('INSERT INTO identity.tenants (id,name) VALUES ($1,$2)', [
          choice,
          input.community,
        ]);
        await client.query(
          "INSERT INTO identity.memberships (tenant,member,role) VALUES ($1,$2,'organizer')",
          [choice, person.member],
        );
      }
      if (choice) {
        const membership = await client.query(
          'SELECT 1 FROM identity.memberships WHERE tenant=$1 AND member=$2',
          [choice, person.member],
        );
        if (!membership.rowCount) throw new Fault(404, 'Community is unavailable.');
      }
      await client.query('UPDATE identity.people SET zone=$1 WHERE id=$2', [input.zone, person.member]);
      await client.query('UPDATE identity.sessions SET tenant=$1 WHERE token_hash=$2', [
        choice ?? null,
        hash(input.session),
      ]);
      return choice;
    });
    return { tenant };
  });
  app.post('/community-invites', async (req, reply) => {
    internal(req);
    const a = await actor(req);
    if (a.role !== 'organizer') throw new Fault(403, 'Organizer access is required.');
    const code = opaque();
    await db().query(
      `INSERT INTO identity.community_invites (id,tenant,token_hash,created_by,expires_at) VALUES ($1,$2,$3,$4,now()+interval '7 days')`,
      [randomUUID(), a.tenant, hash(code), a.member],
    );
    return reply.code(201).send({ code, expiresInDays: 7 });
  });
  app.post('/logout', async (req) => {
    internal(req);
    await db().query('DELETE FROM identity.sessions WHERE token_hash=$1', [
      hash(sessionBody.parse(req.body).session),
    ]);
    return { signedOut: true };
  });
  app.get('/internal/member', async (req) => {
    internal(req);
    const { tenant, email: address } = z.object({ tenant: z.string(), email }).parse(req.query);
    const { rows } = await db().query<{ id: string }>(
      `SELECT p.id FROM identity.people p JOIN identity.memberships m ON p.id=m.member
      WHERE m.tenant=$1 AND p.email=$2`,
      [tenant, address],
    );
    if (!rows[0]) throw new Fault(404, 'Member is unavailable in this community.');
    return rows[0];
  });
}
