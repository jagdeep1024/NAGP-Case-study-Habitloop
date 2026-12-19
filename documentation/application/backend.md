# Backend design

HabitLoop uses six Fastify services. Each service owns its routes and authoritative PostgreSQL schema. The API Gateway/VPC-link/ALB path reaches the SvelteKit web service and webhook service; private ECS service calls remain on the VPC network. Service APIs and JSON schemas are documented in [the OpenAPI contracts](../api/README.md).

## Service boundaries

| Service | Source | Owns and serves |
| --- | --- | --- |
| User | `backend/src/user.ts` | Identity/profile, password/session handling for local mode, Cognito subject mapping, community membership, organizer/member roles and tenant-scoped access-token issuance. Authenticated organizers can issue one-time community invite codes; only SHA-256 hashes are stored and codes expire after seven days. Onboarding consumes a valid code transactionally while adding member membership and switching the session tenant. |
| Activity | `backend/src/activity.ts` | Habits, versioned schedules, occurrence state, missed markers, canonical manual and partner activity logs, and internal snapshots. |
| Challenge | `backend/src/challenge.ts` | Public/private challenge definitions, organizer invites, accepted participation and access checks for cohort summaries. |
| Integration | `backend/src/integration.ts` | Simulated wearable consent/connection, exact-body HMAC webhook validation, receipt idempotency and normalization into activity commands/events. |
| Analytics | `backend/src/analytics.ts`, `backend/src/projection.ts`, `backend/src/dynamo.ts` | Rebuilds member progress from scoped Activity and Challenge facts; writes member summaries and challenge contributions to DynamoDB. |
| Recommendation | `backend/src/recommendation.ts`, `backend/src/projection.ts` | Evidence-based timing/frequency proposals, stable proposal IDs and version-checked apply/dismiss actions. Applying a proposal creates a new Activity schedule version effective on the next local day. |

## Isolation and request authorization

`backend/src/core.ts` establishes a PostgreSQL connection, transactions, per-service roles and shared validation helpers. Public service routes require a signed, short-lived access token issued by User. The token carries tenant, member, role and session key claims and is checked for issuer, audience, algorithm and expiry. Service authentication uses Ed25519/EdDSA: User alone receives `TOKEN_KEY` and derives its private seed; other services retrieve and cache User's public JWK through `GET /internal/token-key`, which requires `x-habitloop-internal`. A missing key fails closed. Internal endpoints otherwise continue to require the shared private channel header (`INTERNAL_KEY`), which remains a security limitation. Database queries scope member-owned records by tenant and member; schemas and DB roles separate service ownership.

The browser session is held by the web server in an HttpOnly cookie. The web server resolves it with User, then forwards the service access token. AWS-mode PostgreSQL connections require TLS certificate validation. Secrets Manager supplies database/service keys to AWS workloads; local defaults are only used in local mode. The EdDSA change narrows access to token signing material, but does not replace the shared `INTERNAL_KEY` contract or address the HTTP internal ALB integration.

## Transactional events and projections

Activity, Challenge and Integration append versioned events to their own outbox in the same PostgreSQL transaction as the state change. An outbox publisher sends the event to EventBridge in AWS or pg-boss locally. Events include a stable event ID, schema version, tenant/member scope and correlation ID.

The AWS partner path is:

1. Integration validates the webhook HMAC and timestamp, checks provider delivery idempotency, and records the receipt.
2. Integration publishes `PartnerActivityReceived.v1`.
3. EventBridge invokes the Normalizer Lambda, which calls Integration normalization and publishes `PartnerActivityNormalized.v1`.
4. The Activity worker consumes the normalized event from SQS and records or updates the canonical activity log. Revisions and deletions are handled as updates rather than double counting.
5. Activity publishes `ActivityRecorded.v1`, `ActivityCorrected.v1`, `OccurrenceMissed.v1` or `HabitChanged.v1` as appropriate.
6. Analytics consumes these events, recomputes from current scoped facts and updates its DynamoDB member projection and per-challenge contribution records. Repeated or stale events therefore do not add a second daily credit.

The local stack uses pg-boss queues with retry/backoff and failed-job queues for the normalize, activity and analytics work. AWS uses SQS queues/DLQs, EventBridge and the Normalizer Lambda. The app has a separate EventBridge delivery-failure queue; see the [CLI verification record](../deployment/verification-2026-12-19.md) for the observed queue configuration and its caveat.

## Data and recommendation rules

Habit schedules are versioned by effective date, in the member's IANA time zone. A scheduled occurrence is Pending until its local day passes; then it is Missed unless a qualifying completed activity exists. A completion takes precedence over a missed marker. Idempotency keys protect manual submission; provider receipt IDs/revisions protect wearable delivery.

Analytics reports current streak, recent scheduled states, completion windows and challenge totals. The recommendation engine requires sufficient scheduled opportunities and compares morning/evening completion evidence before suggesting a time. It stores a versioned proposal; applying it uses an internal Activity schedule endpoint with optimistic version checking.

## Source map

- `backend/src/server.ts` — Fastify process wiring and error logging.
- `backend/src/core.ts` — database, tenant tokens, private channel and service-call helpers.
- `backend/src/events.ts` — outbox publishing and local/AWS event transport.
- `backend/src/setup.ts` and `backend/migrations/` — schema and local synthetic fixtures.
- `backend/src/demo.ts` — local synthetic wearable sender.
- `infra/stack.ts` — AWS VPC, ALBs, ECS, queues, EventBridge, Lambda, RDS, DynamoDB, Cognito, IAM and CloudWatch resources.
