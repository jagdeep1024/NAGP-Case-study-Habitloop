import { json } from '@sveltejs/kit';
import { api } from '$lib/server/api';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = async ({ locals }) => {
  if (!locals.session?.access) return json({ message: 'Sign in to view progress.' }, { status: 401 });
  return json(await api('analytics', '/summary', { access: locals.session.access }));
};
