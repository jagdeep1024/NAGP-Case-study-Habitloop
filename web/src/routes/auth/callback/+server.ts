import { error, redirect } from '@sveltejs/kit';
import { api, isAws, saveSession } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
  const pending = cookies.get('habitloop_oauth');
  cookies.delete('habitloop_oauth', { path: '/auth' });
  const code = url.searchParams.get('code');
  if (!isAws() || !pending || !code) error(400, 'Start sign-in again.');
  const { state, verifier, nonce } = JSON.parse(pending) as {
    state: string;
    verifier: string;
    nonce: string;
  };
  if (state !== url.searchParams.get('state')) error(400, 'The sign-in session expired.');
  let result: { session: string };
  try {
    result = await api('user', '/oidc', { body: { code, verifier, nonce } });
  } catch {
    error(401, 'The identity provider could not complete sign-in. Start again.');
  }
  saveSession(cookies, result.session);
  redirect(303, '/');
};
