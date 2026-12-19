import { randomUUID } from 'node:crypto';
import { error, redirect } from '@sveltejs/kit';
import { actionFailure, api, ApiError, requireActive, SESSION } from '$lib/server/api';
import type { Challenge, Dashboard, Partner, Recommendation, Snapshot } from '$lib/contracts';
import type { Actions, PageServerLoad } from './$types';

const str = (form: FormData, key: string) => String(form.get(key) ?? '');
const selectedDays = (form: FormData) => form.getAll('days').map(Number);
export const load: PageServerLoad = async ({ params, locals, depends }) => {
  const session = locals.session;
  if (!session) redirect(303, '/login');
  const { page } = params;
  if (page === 'onboarding') return { page, tenants: session.tenants, zone: session.person.zone };
  const access = requireActive(locals);
  const read = <T>(service: string, path: string) => api<T>(service, path, { access });
  const base = {
    page,
    zone: session.person.zone,
    idempotency: randomUUID(),
    organizer: session.active?.role === 'organizer',
  };
  switch (page) {
    case 'dashboard': {
      depends('habitloop:dashboard');
      const [snapshot, summary] = await Promise.all([
        read<Snapshot>('activity', '/habits'),
        read<Dashboard>('analytics', '/summary').catch((failure) => {
          if (failure instanceof ApiError && failure.status >= 500) return undefined;
          throw failure;
        }),
      ]);
      return { ...base, snapshot, summary };
    }
    case 'challenges': {
      const challenges = await read<Challenge[]>('challenge', '/challenges');
      return {
        ...base,
        challenges: await Promise.all(challenges.map(async (item) => {
          if (item.visibility === 'private' && !item.joined_at && !base.organizer) return item;
          try {
            const cohort = await read<Challenge['cohort']>('analytics', `/challenges/${encodeURIComponent(item.id)}/cohort`);
            return { ...item, cohort };
          } catch (failure) {
            if (failure instanceof ApiError && [404, 500, 502, 503, 504].includes(failure.status)) return item;
            throw failure;
          }
        })),
      };
    }
    case 'integrations': {
      const [partner, snapshot] = await Promise.all([
        read<Partner>('integration', '/partner-connections'),
        read<Snapshot>('activity', '/habits'),
      ]);
      return { ...base, partner, snapshot };
    }
    case 'recommendations':
      return {
        ...base,
        recommendations: await read<Recommendation[]>('recommendation', '/recommendations'),
      };
    default:
      error(404, 'Page unavailable');
  }
};

export const actions: Actions = {
  onboarding: async ({ locals, cookies, request }) => {
    if (!locals.session) redirect(303, '/login');
    const input = await request.formData();
    try {
      await api('user', '/onboarding', {
        body: {
          session: cookies.get(SESSION),
          tenant: str(input, 'tenant') || undefined,
          invite: str(input, 'invite') || undefined,
          community: str(input, 'community') || undefined,
          zone: str(input, 'zone'),
        },
      });
    } catch (error) {
      return actionFailure(error);
    }
    redirect(
      303,
      locals.session.access || str(input, 'tenant') || str(input, 'community') || str(input, 'invite')
        ? '/dashboard'
        : '/onboarding',
    );
  },
  createHabit: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    try {
      await api('activity', '/habits', {
        access,
        body: {
          name: str(form, 'name'),
          zone: locals.session?.person.zone,
          minutes: Number(form.get('minutes')),
          days: selectedDays(form),
          preferredTime: str(form, 'preferredTime'),
        },
      });
      return { message: 'Habit created.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  log: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    try {
      const response = await api<{ id: string }>(
        'activity',
        `/habits/${encodeURIComponent(str(form, 'habit'))}/completions`,
        {
          access,
          idempotency: str(form, 'idempotency'),
          body: {
            durationMinutes: Number(form.get('minutes')),
            occurredAt: str(form, 'occurredAt') || undefined,
          },
        },
      );
      return { message: 'Walk saved.', logged: response.id };
    } catch (error) {
      return actionFailure(error);
    }
  },
  missed: async ({ request, locals }) => {
    const access = requireActive(locals), form = await request.formData();
    try {
      await api('activity', `/habits/${encodeURIComponent(str(form, 'habit'))}/missed`, {
        access,
        body: { date: str(form, 'date'), expected: Number(form.get('version')) },
      });
      return { message: 'Day marked as missed.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  join: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    const invite = str(form, 'invite'),
      challenge = str(form, 'challenge');
    try {
      const path = invite
        ? `/challenge-invites/${encodeURIComponent(invite)}/accept`
        : `/challenges/${encodeURIComponent(challenge)}/join`;
      await api('challenge', path, { access, body: {} });
      return { message: invite ? 'Invitation accepted.' : 'Challenge joined.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  createChallenge: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    try {
      await api('challenge', '/challenges', {
        access,
        body: {
          name: str(form, 'name'),
          visibility: str(form, 'visibility'),
          zone: locals.session?.person.zone,
          starts: str(form, 'starts'),
          ends: str(form, 'ends'),
          minutes: Number(form.get('minutes')),
        },
      });
      return { message: 'Challenge published.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  invite: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    try {
      await api('challenge', `/challenges/${encodeURIComponent(str(form, 'challenge'))}/invite`, {
        access,
        body: { email: str(form, 'email') },
      });
      return { message: 'Invitation sent.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  communityInvite: async ({ locals }) => {
    const access = requireActive(locals);
    try {
      const result = await api<{ code: string; expiresInDays: number }>('user', '/community-invites', { access, body: {} });
      return { message: `Community invitation code (valid ${result.expiresInDays} days): ${result.code}` };
    } catch (error) {
      return actionFailure(error);
    }
  },
  link: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    let consent: { consentUrl: string };
    try {
      consent = await api('integration', '/partner-connections/simulated-wearable/link', {
        access,
        body: { habit: str(form, 'habit') },
      });
    } catch (error) {
      return actionFailure(error);
    }
    redirect(303, consent.consentUrl);
  },
  disconnect: async ({ locals }) => {
    try {
      await api('integration', '/partner-connections/disconnect', {
        access: requireActive(locals),
        body: {},
      });
      return { message: 'Provider disconnected.' };
    } catch (error) {
      return actionFailure(error);
    }
  },
  suggest: async ({ request, locals }) => {
    const access = requireActive(locals),
      form = await request.formData();
    const action = str(form, 'decision') === 'apply' ? 'apply' : 'dismiss';
    try {
      await api('recommendation', `/recommendations/${encodeURIComponent(str(form, 'id'))}/${action}`, {
        access,
        body: { expected: Number(form.get('version')) },
      });
      return {
        message:
          action === 'apply'
            ? 'Schedule updated. The new schedule starts tomorrow.'
            : 'Suggestion dismissed.',
      };
    } catch (error) {
      return actionFailure(error);
    }
  },
};
