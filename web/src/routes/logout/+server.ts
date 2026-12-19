import { redirect } from '@sveltejs/kit';
import { api, SESSION } from '$lib/server/api';
import type { RequestHandler } from './$types';
export const POST: RequestHandler = async ({ cookies }) => {
  const session = cookies.get(SESSION);
  if (session) await api('user', '/logout', { body: { session } });
  cookies.delete(SESSION, { path: '/' });
  redirect(303, '/login');
};
