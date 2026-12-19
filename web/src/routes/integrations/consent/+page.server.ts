import { error, redirect } from '@sveltejs/kit';
import { actionFailure, api, requireActive } from '$lib/server/api';
import type { Actions, PageServerLoad } from './$types';
export const load: PageServerLoad = ({ locals, url }) => {
  requireActive(locals);
  const state = url.searchParams.get('state');
  if (!state) error(400, 'Start the connection from Integrations.');
  return { state };
};
export const actions: Actions = {
  default: async ({ locals, request }) => {
    const access = requireActive(locals),
      form = await request.formData();
    try {
      await api('integration', '/partner-connections/simulated-wearable/approve', {
        access,
        body: { state: form.get('state') },
      });
    } catch (error) {
      return actionFailure(error);
    }
    redirect(303, '/integrations');
  },
};
