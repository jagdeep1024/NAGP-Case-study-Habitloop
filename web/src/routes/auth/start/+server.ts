import { createHash, randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { error, redirect } from '@sveltejs/kit';
import { isAws } from '$lib/server/api';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ cookies }) => {
  if (!isAws() || !env.COGNITO_DOMAIN || !env.COGNITO_CLIENT_ID || !env.ORIGIN)
    error(404, 'Managed sign-in is unavailable.');
  const state = randomBytes(24).toString('base64url'),
    verifier = randomBytes(32).toString('base64url'),
    nonce = randomBytes(24).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  cookies.set('habitloop_oauth', JSON.stringify({ state, verifier, nonce }), {
    path: '/auth',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 600,
  });
  redirect(
    303,
    `${env.COGNITO_DOMAIN}/oauth2/authorize?${new URLSearchParams({
      client_id: env.COGNITO_CLIENT_ID,
      response_type: 'code',
      scope: 'openid email profile',
      redirect_uri: `${env.ORIGIN}/auth/callback`,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      nonce,
      state,
    })}`,
  );
};
