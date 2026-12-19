import type { LayoutServerLoad } from './$types';
export const load: LayoutServerLoad = ({ locals }) => ({
  person: locals.session?.person ?? null,
  active: locals.session?.active ?? null,
});
