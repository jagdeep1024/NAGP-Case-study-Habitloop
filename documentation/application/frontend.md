# Frontend design

The web client is a server-rendered SvelteKit application built with Svelte 5, the Node adapter and Lit custom elements. The browser never calls the six backend services directly. SvelteKit server loads and actions call the private service network and return view data or action results.

## Routes and ownership

| Route | Responsibility |
| --- | --- |
| `/` | Redirects to sign-in, onboarding or the dashboard according to the server-verified session. |
| `/login` | Local login/registration actions. In AWS mode, `Continue to sign in` starts the Cognito authorization flow. |
| `/onboarding` | Separate forms create/select a community or join using a one-time organizer invite code while choosing a time zone. A successful invite joins as a member and redirects to Dashboard. |
| `/dashboard` | Shows habits, local scheduled-day state, recent activity, progress freshness and challenge totals. |
| `/challenges` | Lists visible challenges, invitations, membership state and authorized aggregate cohort totals. Organizers can publish challenges, invite members, and generate a one-time community invite code. |
| `/integrations` | Shows provider connection state and the habit selected for imports. The simulated provider uses a separate consent page. |
| `/recommendations` | Shows timing or frequency proposals with the underlying completion evidence and version-checked apply/dismiss actions. |
| `/auth/start`, `/auth/callback` | AWS Cognito authorization start and callback handlers. |
| `/health` | Web process health response used by deployment checks. |

The route-level server implementation is in `web/src/routes/[page]/+page.server.ts`; the shared view is `web/src/routes/[page]/+page.svelte`. Login and Cognito flows have dedicated route handlers. The root layout supplies navigation and account context.

## Sessions and service calls

`web/src/hooks.server.ts` reads the `habitloop_session` cookie and asks User to verify the session before resolving the route. The cookie is HttpOnly and SameSite=Lax; AWS mode also sets Secure. The server-side API helper sends the internal channel header and, when required, a short-lived tenant/member access token. It applies `cache-control: no-store` to application HTML and API-driven pages; immutable frontend assets use separate cache headers.

Server actions handle registration, login, onboarding, habit creation/logging/missed markers, challenge publishing/joining/invites, wearable consent/disconnect and recommendation decisions. Mutations do not submit AWS secrets from the browser. Activity log forms carry an idempotency key so a repeated submission cannot create a second canonical manual log.

## State and reusable elements

The dashboard view uses Svelte 5 runes: `$state` holds the refreshed summary/error state, `$derived` maps page data and action responses, and `$effect` starts/stops dashboard refresh behavior. After a manual activity is submitted, the dashboard shows an immediate saved state and refreshes the Analytics projection. The design favors server-owned domain state over a parallel client cache.

`web/src/lib/widgets.ts` registers four reusable Lit elements:

- `hl-summary` wraps a habit summary and its form slots.
- `hl-challenge` wraps challenge cards.
- `hl-partner` reflects connected/disconnected state for the provider tile.
- `hl-trend` renders the recent completion pattern.

These elements provide presentation boundaries; SvelteKit owns route data and form actions. Detailed API shapes are in [the service contracts](../api/README.md). Local and cloud screenshots are indexed in [the review gallery](../review/README.md).

## Relevant source

- `web/src/routes/` — page loads, server actions, auth start/callback and health.
- `web/src/lib/server/api.ts` — private service calls, cookie options and tenant access token handling.
- `web/src/lib/widgets.ts` — Lit elements.
- `web/src/routes/[page]/+page.svelte` — page rendering and reactive dashboard refresh.
