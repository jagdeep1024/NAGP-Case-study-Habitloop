import { json } from '@sveltejs/kit';
export const GET = () => json({ service: 'web', status: 'ready' });
