import { env } from '$env/dynamic/private';
import { fail, redirect } from '@sveltejs/kit';
import type { Cookies } from '@sveltejs/kit';

export const isAws = () => env.HABITLOOP_MODE === 'aws';
export const SESSION = 'habitloop_session';
export const cookieOptions = () => ({
  path: '/',
  sameSite: 'lax' as const,
  secure: isAws(),
  httpOnly: true,
  maxAge: 12 * 60 * 60,
});

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  service: string,
  path: string,
  options: { body?: unknown; access?: string; idempotency?: string } = {},
): Promise<T> {
  const url = env[`${service.toUpperCase()}_URL`] ?? `http://${service}:8080`;
  const internal = env.INTERNAL_KEY ?? (isAws() ? undefined : 'habitloop-local-private-channel-v1');
  if (!internal) throw new ApiError(503, 'Service configuration is incomplete.');
  let response: Response;
  try {
    response = await fetch(url + path, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: {
        'x-habitloop-internal': internal,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.access ? { authorization: `Bearer ${options.access}` } : {}),
        ...(options.idempotency ? { 'idempotency-key': options.idempotency } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(7000),
    });
  } catch {
    throw new ApiError(503, 'The service is temporarily unavailable. Try again.');
  }
  const value = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(response.status, value.message ?? 'The request could not be saved.');
  return value as T;
}
export function actionFailure(error: unknown) {
  if (error instanceof ApiError) return fail(error.status, { error: error.message });
  if (error instanceof RangeError) return fail(422, { error: 'Choose a valid date and time.' });
  throw error;
}
export function requireActive(locals: App.Locals) {
  if (!locals.session) redirect(303, '/login');
  if (!locals.session.access) redirect(303, '/onboarding');
  return locals.session.access;
}
export function saveSession(cookies: Cookies, value: string) {
  cookies.set(SESSION, value, cookieOptions());
}
