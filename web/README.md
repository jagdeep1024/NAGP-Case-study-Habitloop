# Web frontend workspace

The browser UI is a SvelteKit Node application. Server-side page loads/actions call the private backend services; the browser does not receive the service-channel key or AWS credentials. Svelte 5 runes manage page-local refresh state, while Lit custom elements provide reusable summary, challenge, partner and trend presentation elements.

The frontend includes an organizer community-invite action and a separate onboarding form for one-time invite codes; successful joins enter the invited community as a member. The complete invitation journey is covered by Playwright.

## Source map

- `src/routes/+page.server.ts` — signed-in routing.
- `src/routes/login/` and `src/routes/auth/` — local login/registration and AWS Cognito start/callback.
- `src/routes/[page]/` — onboarding, dashboard, challenges, integrations and recommendations.
- `src/routes/integrations/consent/` — simulated wearable consent screen.
- `src/lib/server/api.ts` — server-to-service calls and cookie configuration.
- `src/lib/widgets.ts` — Lit custom elements.

## Workspace commands

Run these from the repository root:

```sh
npm run check -w @habitloop/web
npm run build -w @habitloop/web
npm run test:browser
```

`npm run test:browser` expects a running, freshly seeded Compose stack. See [frontend design](../documentation/application/frontend.md), [user walkthrough](../documentation/USER-WALKTHROUGH.md) and [local setup](../documentation/SETUP.md).
