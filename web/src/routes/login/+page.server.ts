import { redirect } from '@sveltejs/kit';
import { api, actionFailure, isAws, saveSession } from '$lib/server/api';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  if (locals.session) redirect(303, locals.session.access ? '/dashboard' : '/onboarding');
  return { managed: isAws() };
};
export const actions: Actions = {
  login: async ({ request, cookies }) => {
    const input = await request.formData();
    try {
      const response = await api<{ session: string }>('user', '/login', {
        body: { email: input.get('email'), password: input.get('password') },
      });
      saveSession(cookies, response.session);
    } catch (error) {
      return actionFailure(error);
    }
    redirect(303, '/');
  },
  register: async ({ request, cookies }) => {
    const input = await request.formData();
    try {
      const response = await api<{ session: string }>('user', '/register', {
        body: { email: input.get('email'), password: input.get('password'), name: input.get('name') },
      });
      saveSession(cookies, response.session);
    } catch (error) {
      return actionFailure(error);
    }
    redirect(303, '/onboarding');
  },
};
