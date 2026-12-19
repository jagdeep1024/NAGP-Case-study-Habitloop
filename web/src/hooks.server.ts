import { error, type Handle } from '@sveltejs/kit';
import { api, ApiError, SESSION } from '$lib/server/api';
import type { Session } from '$lib/contracts';

export const handle: Handle = async ({ event, resolve }) => {
  event.locals.session = null;
  const cookie = event.cookies.get(SESSION);
  if (cookie)
    try {
      event.locals.session = await api<Session>('user', '/session', { body: { session: cookie } });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401)
        event.cookies.delete(SESSION, { path: '/' });
      else error(503, 'Sign-in is temporarily unavailable.');
    }
  const response = await resolve(event);
  if (!event.url.pathname.startsWith('/_app/') && !event.url.pathname.startsWith('/assets/'))
    response.headers.set('cache-control', 'no-store');
  return response;
};
