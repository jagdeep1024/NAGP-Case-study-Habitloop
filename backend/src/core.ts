import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { jwtVerify, SignJWT } from 'jose';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

export const services = [
  'user',
  'activity',
  'challenge',
  'integration',
  'analytics',
  'recommendation',
] as const;
export type Service = (typeof services)[number];
export const schemas: Record<Service, string> = {
  user: 'identity',
  activity: 'activity',
  challenge: 'challenge',
  integration: 'integration',
  analytics: 'analytics',
  recommendation: 'recommendation',
};
const mode = process.env.HABITLOOP_MODE ?? 'local';
export const aws = mode === 'aws';

export function setting(name: string, local?: string) {
  const value = process.env[name] || (aws ? undefined : local);
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

export const internalKey = () => setting('INTERNAL_KEY', 'habitloop-local-private-channel-v1');
export const webhookKey = () => setting('WEBHOOK_KEY', 'habitloop-local-simulated-provider-v1');
const tokenKey = () =>
  new TextEncoder().encode(setting('TOKEN_KEY', 'habitloop-local-user-signing-key-32-bytes'));
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const opaque = () => randomBytes(32).toString('base64url');
export const equals = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function checkPassword(password: string, digest: string) {
  const [salt, expected] = digest.split(':');
  return !!salt && !!expected && equals(scryptSync(password, salt, 64).toString('hex'), expected);
}

export function connectionConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL };
  return {
    host: setting('PGHOST', 'postgres'),
    port: Number(process.env.PGPORT ?? '5432'),
    database: setting('PGDATABASE', 'habitloop'),
    user: setting('PGUSER', 'habitloop'),
    password: setting('PGPASSWORD', 'habitloop'),
    ssl: aws ? { rejectUnauthorized: true } : undefined,
  };
}
let database: Pool | undefined;
export const db = () => (database ??= new Pool({ ...connectionConfig(), max: 8 }));
export async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class Fault extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
const scope = z.object({
  tenant: z.string().min(1),
  member: z.string().min(1),
  sessionKey: z.string().length(64),
  role: z.enum(['member', 'organizer']),
});
export type Scope = z.infer<typeof scope>;
export async function token(context: Scope) {
  return new SignJWT(context)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('habitloop-user')
    .setAudience('habitloop-service')
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(tokenKey());
}
export async function actor(req: FastifyRequest): Promise<Scope> {
  try {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new Error('Missing token');
    const { payload } = await jwtVerify(authorization.slice(7), tokenKey(), {
      issuer: 'habitloop-user',
      audience: 'habitloop-service',
      algorithms: ['HS256'],
    });
    return scope.parse(payload);
  } catch {
    throw new Fault(401, 'Sign in again.');
  }
}
export function internal(req: FastifyRequest) {
  const received = req.headers['x-habitloop-internal'];
  if (typeof received !== 'string' || !equals(received, internalKey()))
    throw new Fault(403, 'Forbidden');
}
export const ref = z.string().min(1).max(140);
export const scopeQuery = z.object({ tenant: ref, member: ref });
export function endpoint(service: Service) {
  return process.env[`${service.toUpperCase()}_URL`] ?? `http://${service}:8080`;
}
export async function serviceCall<T>(
  service: Service,
  path: string,
  body?: unknown,
  access?: string,
): Promise<T> {
  const response = await fetch(endpoint(service) + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-habitloop-internal': internalKey(),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(access ? { authorization: access } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Fault(response.status, value.message ?? 'A service is unavailable.');
  return value as T;
}
export const subjectPath = (path: string, item: { tenant: string; member: string }) =>
  `${path}?${new URLSearchParams({ tenant: item.tenant, member: item.member })}`;

export async function lock(client: PoolClient, ...scope: string[]) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(scope)]);
}
