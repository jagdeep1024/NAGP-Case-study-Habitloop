# HabitLoop

**A multi-tenant walking-habit, community-challenge and partner-integration platform.** HabitLoop demonstrates six service boundaries, a SvelteKit/Lit frontend, idempotent event processing, tenant-scoped analytics, actionable recommendations and an AWS deployment with private workloads.

The project was developed for the NAGP 2026 Technology Band II case study. Its eight requested deliverables are mapped in [the requirements guide](documentation/requirements.md). The complete documentation is available in [the documentation folder](documentation/README.md).

**Public GitHub repository**

[https://github.com/jagdeep1024/NAGP-Case-study-Habitloop](https://github.com/jagdeep1024/NAGP-Case-study-Habitloop)

## What it does

- Members create habits with an IANA time zone, daily goal, preferred time and scheduled days. Each habit has versioned schedules and per-day Pending, Missed, Completed or Unscheduled states.
- Members join public challenges or accept organizer invitations. Challenge progress counts at most one qualifying day per member and challenge.
- Organizers can generate one-time, seven-day community invite codes for member onboarding; only a hash is stored.
- A simulated wearable integration uses consent, signed HTTP webhook requests, receipt idempotency, revisions and deletion handling.
- Analytics projects streaks, recent activity, completion windows and challenge contributions.
- Recommendations compare evidence and create version-checked schedule changes effective on the next local day.
- A local Docker Compose profile and a regional AWS demonstration profile exercise the same application boundaries.

## Architecture

![HabitLoop service architecture](documentation/architecture/01-service-architecture.png)

The SvelteKit web service calls six Fastify services: User, Activity, Challenge, Integration, Analytics and Recommendation. PostgreSQL holds service-owned transactional data. Transactional outboxes publish versioned, correlation-aware events. Local asynchronous processing uses pg-boss; AWS uses EventBridge, SQS workers and a Normalizer Lambda. Analytics stores member summaries and challenge contributions in DynamoDB.

The web server validates the session with User and forwards a short-lived tenant/member token to each service. Browser requests never receive the private service header or AWS credentials. Private challenge cohort access is checked by Challenge before Analytics returns aggregate totals.

![Verified AWS deployment topology](documentation/architecture/03-aws-deployment.png)

The deployed AWS entry point is a regional API Gateway HTTPS API. Its VPC link targets an internal ALB in public subnets; the ALB routes to ECS tasks in private application subnets. A scoped Lambda serves immutable assets from private S3. PostgreSQL is in isolated data subnets. The earlier internet-facing ALB remains active with restricted ingress pending a separate cleanup review.

The optional CloudFront profile is shown separately in [the CloudFront design](documentation/architecture/03-aws-cloudfront-design.png). CloudFront distribution access was declined for this account pending additional billing history, so the deployed API Gateway profile does not provide global edge caching. S3 assets are served through the regional API Gateway/Lambda path; global edge delivery remains unavailable under the account restriction.

See the [diagram index](documentation/architecture/README.md), [frontend design](documentation/application/frontend.md), and [backend design](documentation/application/backend.md) for implementation details.

## Requirements coverage

| Case-study session | Implementation |
| --- | --- |
| Session 1 — microservices | Six private service boundaries, tenant-scoped data, transactional outboxes, challenge cohorts and recommendations. |
| Session 2 — frontend | SvelteKit routes and server actions, Svelte 5 runes, reusable Lit elements, simulated wearable consent and interactive schedule suggestions. |
| Session 3 — AWS | Regional API Gateway ingress, segmented VPC, ALBs, ECS/Fargate, private ECR, encrypted RDS, DynamoDB, EventBridge, SQS, Lambda, Secrets Manager, IAM and CloudWatch. The regional endpoint documents the account-specific CloudFront/global-caching limitation. |

The full bullet-by-bullet and end-to-end mapping is in [documentation/requirements.md](documentation/requirements.md); AWS trade-offs are in [requirements alignment](documentation/deployment/requirements-alignment.md).

## Submission deliverables

| # | Requested deliverable | Status and location |
| --- | --- | --- |
| 1 | Public GitHub repository with source code and commits | [Public repository](https://github.com/jagdeep1024/NAGP-Case-study-Habitloop) with related source, infrastructure and documentation commits. |
| 2 | README architecture overview and microservice interactions, including Recommendation | This README plus [service architecture](documentation/architecture/01-service-architecture.png), [activity flow](documentation/architecture/04-activity-flow.png) and [backend design](documentation/application/backend.md). |
| 3 | Step-by-step Docker Compose setup | [Local setup guide](documentation/SETUP.md) and [workspace instructions](backend/README.md), [web/README.md](web/README.md). |
| 4 | OpenAPI/Swagger or Postman contracts, including Recommendation | Six OpenAPI 3.1 files indexed in [documentation/api/README.md](documentation/api/README.md), including `recommendation.json`. |
| 5 | End-to-end registration, activity, missed/completed, analytics and recommendation walkthrough | [User walkthrough](documentation/USER-WALKTHROUGH.md) with [local and cloud screenshots](documentation/review/README.md). The verified AWS walkthrough includes one synthetic challenge-fixture duplication caveat documented in the guide. |
| 6 | Network architecture diagram | [Verified AWS topology](documentation/architecture/03-aws-deployment.png); optional CloudFront and conceptual diagrams are labeled in the [architecture index](documentation/architecture/README.md). |
| 7 | Cloud deployment documentation and actual AWS screenshots | [AWS runbook](documentation/deployment/aws-deployment.md), [CLI verification](documentation/deployment/verification-2026-12-19.md) and [AWS Console screenshots](documentation/deployment/evidence/README.md). Screenshot-only gaps are distinguished from CLI verification. |
| 8 | 5–10 minute demo recording with transcript | [HabitLoop-Demonstration.mp4](HabitLoop-Demonstration.mp4) is about 8 minutes 18 seconds; see [transcript](HabitLoop-Video-Transcript.txt). The video includes full, unredacted AWS Console pages with the actual Console username as requested; shareable stills separately mask account/resource IDs. No passwords or secret values are included. |

## Run locally

Install Docker Engine or Docker Desktop with Docker Compose v2. Start the stack from the repository root:

```sh
docker compose up --build --wait
```

Open [http://localhost:3000](http://localhost:3000). The web service is the only published application port. PostgreSQL and DynamoDB Local persist state in named volumes. The first run builds the application and initializes schema/data.

The seeded local-only accounts are synthetic:

| Account | Email | Password |
| --- | --- | --- |
| Mira · Northside Walkers | `mira@habitloop.test` | `habitloop-demo` |
| Zoe · Riverside Runners | `zoe@habitloop.test` | `habitloop-demo` |

For prerequisites, alternate ports, clean isolated review stacks and troubleshooting, follow [documentation/SETUP.md](documentation/SETUP.md). See [the walkthrough](documentation/USER-WALKTHROUGH.md) and the [six OpenAPI 3.1 contracts](documentation/api/README.md).

Development uses Node.js 24:

```sh
npm ci
npm run check
npm test
npx playwright install chromium
npm run test:browser
npm run test:compose
npm run aws:check
```

`npm run aws:check` synthesizes configuration checks and does not deploy resources. Browser and Compose tests need a running Docker engine and freshly seeded fixtures.

**Latest code verification:** `npm run check` passed and `npm test` passed all five domain tests. This README does not claim a passing browser or Compose recovery suite from the final review pass.

## Verified AWS demonstration

The recorded verification was performed on 19 December 2026 in `ap-south-1`:

- Delivery, Foundation, Migration and Workloads stacks reached `UPDATE_COMPLETE`; the HTTP API VPC link was `AVAILABLE`.
- `GET /health` returned HTTP 200. `/review`, `/login` and the linked login stylesheet returned HTTP 200. The web target on the internal ALB was healthy.
- Cognito sign-in completed with a Secure, HttpOnly, SameSite=Lax session cookie. The walkthrough used an existing synthetic identity/community.
- Nine synthetic completions across sixteen prior scheduled days yielded morning 6/8 and evening 3/8 evidence. The 07:15 recommendation was applied as schedule version 3, effective 20 December 2026 in `America/New_York`.
- A signed wearable delivery returned HTTP 202 and the duplicate retry returned HTTP 200 with `duplicate: true`. A challenge card showed one participant and one credited day after the manual and duplicate wearable events.
- The AWS screenshot index and CLI verification report are in [documentation/deployment/evidence](documentation/deployment/evidence/README.md) and [verification-2026-12-19.md](documentation/deployment/verification-2026-12-19.md).

**Known demo caveats:** repeated Playwright recovery created seven same-name challenge rows in the synthetic community (six joined, one unjoined); no rows were deleted. The public screenshot uses one joined-card crop. The Migration task uses image tag `habitloop-demo-20261219-02` for a Cognito subject parser adjustment; the running Workloads services and S3 assets remain on the earlier image release. The older internet-facing ALB is still provisioned and should be reviewed before AWS cleanup. The current CloudWatch search did not find the earlier correlation events, so the Phase 2 event trace is historical evidence rather than a current log query result.

### Post-review corrections

The implementation review identified improvements to community membership, monitoring and service authentication. The application and AWS infrastructure definitions incorporate these corrections, supported by the verification results below.

| Review finding | Correction and status |
| --- | --- |
| Community membership | Organizers can issue one-time invitation codes. A newly registered member can redeem a code to join an existing community and participate in its challenges. |
| CloudWatch coverage | The AWS infrastructure definition configures monitoring for the active ALB and regional API Gateway for latency and 5xx errors, and alarms on unexpected ECS service-task stops. |
| Service authentication | Only User receives the private Ed25519 signing material. Other services validate tokens using its public verification key. The shared internal API credential and private HTTP transport remain limitations. |
| Global frontend distribution | CDK includes a CloudFront and private S3 delivery profile for supported AWS accounts, alongside the regional HTTPS demonstration profile. |
| Critical AWS configuration evidence | Additional read-only checks confirm ECS scaling policies, both ALBs' listener settings and target health. See the [verification record](documentation/deployment/verification-2026-12-19.md) for the deployed revision. |

The corrected source passed `npm run check`, all six unit tests, all five browser tests against a fresh isolated Docker Compose stack, and `npm run aws:check` for both AWS delivery profiles.

For configuration and operating instructions, see [the deployment notes](documentation/deployment/aws-deployment.md#implementation-review-and-corrections). Keep `.aws.env`, credentials and private recordings outside the submitted source package.

## Documentation and artifacts

- [Documentation index](documentation/README.md)
- [Case-study requirement mapping](documentation/requirements.md)
- [Local setup](documentation/SETUP.md) · [user walkthrough](documentation/USER-WALKTHROUGH.md) · [API contracts](documentation/api/README.md)
- [Architecture diagrams](documentation/architecture/README.md) · [frontend design](documentation/application/frontend.md) · [backend design](documentation/application/backend.md)
- [AWS deployment guide](documentation/deployment/aws-deployment.md) · [Console evidence](documentation/deployment/evidence/README.md) · [verification record](documentation/deployment/verification-2026-12-19.md)
- [Demonstration video](HabitLoop-Demonstration.mp4) · [video transcript](HabitLoop-Video-Transcript.txt) · [review screenshots](documentation/review/README.md)
- [Case-study report](documentation/case-study.md) · [PDF export](HabitLoop-Case-Study.pdf)

## Repository and submission status

The public repository is [jagdeep1024/NAGP-Case-study-Habitloop](https://github.com/jagdeep1024/NAGP-Case-study-Habitloop). The reviewed source, infrastructure and documentation are organized into related commits.

The Markdown report and 16-page PDF export accompany the demonstration. The submission ZIP contains the reviewed source, documentation and demonstration artifacts for OneDrive upload and form submission.

### Submission checklist

- [x] Source, six API contracts, architecture diagrams, Docker Compose guide and walkthrough are present.
- [x] AWS runbook, verification record and original AWS Console screenshots are present; see the screenshot-specific limitations in the evidence index.
- [x] Demonstration video, transcript, case-study Markdown and PDF export are present for review.
- [x] Review of the current source and documentation, organized into related Git commits.
- [ ] OneDrive upload and submission form are handled separately.

## Repository layout

```text
package.json, package-lock.json    npm workspaces and shared scripts
Dockerfile, compose.yaml           Container build and local stack
backend/                 Six Fastify services, migrations and event/worker modules
  README.md               Backend boundary map and workspace commands
web/                     SvelteKit application, server routes/actions and Lit elements
  README.md               Frontend route/component map and workspace commands
infra/                   AWS CDK stacks for delivery, foundation, migration and workloads
  README.md               Stack map and AWS workspace commands
scripts/                 AWS deployment and local verification entry points
tests/                   Domain, browser and Compose recovery checks
documentation/
  README.md               Documentation navigation
  SETUP.md, USER-WALKTHROUGH.md
  requirements.md         Original Session 1/2/3 and delivery mapping
  case-study.md            Case-study report
  application/           Frontend and backend design notes
  api/                   Six OpenAPI 3.1 contracts
  architecture/           Seven conceptual/verified service, flow and AWS diagrams
  deployment/             Runbook, requirement alignment, verification, and evidence PNGs
  review/                 Static reviewer page and local/cloud walkthrough stills
HabitLoop-Case-Study.pdf       Case-study report export
HabitLoop-Demonstration.mp4    Final 8:18 demonstration video
HabitLoop-Video-Transcript.txt Video transcript
```

Credentials, unpublished recordings and private assignment working files are kept outside the public source package. Original AWS Console screenshots are included under `documentation/deployment/evidence/`.
