# Backend workspace

This workspace contains the six Fastify services and their domain/event modules. Each service has a separate PostgreSQL schema and database role; tenant/member scope is carried by short-lived User-issued service tokens. The Local Compose mode uses pg-boss and DynamoDB Local. The AWS mode uses EventBridge, SQS and the Normalizer Lambda.

## Modules

- `src/user.ts` — sessions, identity, Cognito subject mapping, communities and memberships.
- `src/activity.ts` — habit schedules, missed occurrences, manual and partner activity logs.
- `src/challenge.ts` — challenges, invitations, membership and cohort authorization.
- `src/integration.ts` — simulated wearable consent, signed receipts, idempotency and normalization.
- `src/analytics.ts`, `src/projection.ts`, `src/dynamo.ts` — member summary and challenge contribution projections.
- `src/recommendation.ts` — evidence-based suggestions and version-checked schedule changes.
- `src/events.ts`, `src/core.ts` — transactional outbox transport, tenant tokens, database and service-call helpers.
- `migrations/` — initial schema and data-model changes.

## Workspace commands

Run these from the repository root:

```sh
npm run build -w @habitloop/backend
npm test
docker compose logs -f user activity challenge integration analytics recommendation
```

See [backend design](../documentation/application/backend.md), [API contracts](../documentation/api/README.md) and [local setup](../documentation/SETUP.md). Do not place AWS credentials or secret values in source files.

The User service supports organizer-created one-time community invites and User-owned Ed25519 token signing with a private public-key endpoint. These paths are documented in the User API contract and covered by local verification.
