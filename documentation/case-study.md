# HabitLoop: A Multi-Tenant Activity Platform with External Integrations

**Case Study 1 · Community Challenge and Partner Integration Platform**

**NAGP 2026 · Technology Band II**

**Prepared by** Jagdeep Singh

## Executive summary

HabitLoop gives members of a community one place to build habits, participate in challenges, and see their progress. Members can log activities manually and optionally connect a wearable or partner app. Challenge organizers can decide who may discover or join a challenge. A member’s underlying activity history stays private while authorized participants see challenge progress.

The proposed architecture uses six services with clear ownership. PostgreSQL on Amazon RDS holds the authoritative records for users, habits, challenge membership, activity logs, and partner connections. EventBridge routes committed changes, Lambda validates and normalizes partner activity, and SQS buffers work for the Activity and Analytics consumers. DynamoDB serves dashboard summaries and challenge progress. SvelteKit runs on Amazon ECS. The deployed regional entry point is Amazon API Gateway; a scoped Lambda serves immutable frontend assets from private Amazon S3, while dynamic requests use a VPC Link to an internal Application Load Balancer.

The design separates two outcomes users need to understand. HabitLoop confirms a manual completion as soon as the activity is saved. Streaks and challenge totals update after Analytics processes the change. The same activity rules apply to wearable data, and duplicate notifications or overlapping manual and wearable reports cannot add a second credit for the same qualifying day. The verified cloud walkthrough used an administrator-created synthetic Cognito identity and existing demo community. The executed journey and measured results are distinguished from the broader proposed design in Section 5.

**Contents**

1. [Requirements and design assumptions](#1-requirements-and-design-assumptions)
2. [Microservices design](#2-session-1--microservices-design)
3. [Frontend design](#3-session-2--frontend-design)
4. [AWS deployment and security](#4-session-3--aws-deployment-and-security)
5. [Verified demonstration walkthrough](#5-verified-demonstration-walkthrough)
6. [Scalability, trade-offs, and validation](#6-scalability-trade-offs-and-validation)
7. [Conclusion](#7-conclusion)
8. [Case-study deliverables](#8-case-study-deliverables-and-project-artifacts)
9. [References and illustrative contracts](#9-references-and-illustrative-contracts)
10. [Actual implementation and verification](#10-actual-implementation-and-verification)

## 1. Requirements and design assumptions

### 1.1 Users and access rules

| Actor | Main responsibilities |
| --- | --- |
| Member | Set up habits, log activities, join eligible challenges, manage a partner connection, and apply or dismiss recommendations. |
| Challenge organizer | Set challenge dates and scoring rules, choose visibility, and invite members within the tenant. |
| Tenant administrator | Manage membership and tenant roles. Personal activity and integration records remain restricted to their members and authorized services. |
| Partner provider | Deliver activity notifications for authorized connections, including corrections and deletions. |
| Platform operator | Maintain service health and investigate delivery failures using operational metadata under restricted access. |

A **tenant** is a community or organization. A person can have memberships in several tenants and works in one active tenant per session context. In this design, public means discoverable by signed-in members of that tenant. An invite-only challenge requires an invitation for the intended member. Invite acceptance checks the active tenant, intended recipient, expiry, and challenge state, then creates the participation record in a single transaction. A tenant switch rechecks membership and reloads the dashboard, challenges, and integration status for the new tenant. The User Service owns memberships and tenant identity. The Challenge Service owns participation and visibility. [AWS SaaS identity](https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/saas-identity.html) · [AWS tenant isolation](https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/tenant-isolation.html)

### 1.2 Initial product scope

- Members can create a habit with a local time zone, selected days, and a preferred time. The walking example uses a daily habit and a 30-minute completion threshold.
- A challenge defines its own time zone, date window, and scoring rule. The initial rule gives a participant one point for a qualifying activity per challenge-local day, while they are eligible to participate.
- The design uses a simulated provider to demonstrate account linking, notifications, retries, corrections, and disconnect. The provider connection is assigned to one receiving tenant at a time in the initial design. Garmin’s push and ping/pull options and Strava’s activity change notifications inform the integration boundary. [Garmin Activity API](https://developer.garmin.com/gc-developer-program/enterprise/activity-api/) · [Strava webhook model](https://developers.strava.com/docs/webhooks/)
- The first release uses one AWS Region across two Availability Zones. Load, freshness, and recovery figures in Section 6 are proposed planning and validation targets.

## 2. Session 1 · Microservices design

### 2.1 Service boundaries and communication

![HabitLoop service map showing SvelteKit, the partner provider, six private tenant-scoped services, and supporting stores and queues.](architecture/01-service-architecture.svg)

*Figure 1. Service boundaries and data ownership. SvelteKit uses private APIs, while the partner provider sends notifications to Integration.*

| Service | Owns | Interface and responsibility |
| --- | --- | --- |
| **User** | Authentication integration, session identity, tenant memberships, roles, and profiles | Performs sign-up and sign-in through a managed identity provider. Resolves a verified user and tenant membership for the SvelteKit server. |
| **Activity** | Habit schedules, schedule versions, activity logs, and habit-day credit | Accepts manual writes and normalized partner work. Applies activity rules and records completion or correction before publishing an event. |
| **Challenge** | Challenge definitions, visibility, invitations, memberships, and versioned scoring rules | Authorizes discovery, joining, and access to participant summaries. Publishes time-effective rules and membership history for Analytics. |
| **Integration** | Provider connections, credential references, receipt and normalization state, and provider identities | Authenticates partner delivery, records an RDS receipt, and uses Lambda to normalize provider data. Supplies a scoped connection status to the Activity worker. |
| **Analytics** | Dashboard projections, streaks, challenge progress, and cohort summaries | Consumes Activity and Challenge events. Builds tenant-scoped DynamoDB views and exposes authorized queries for the dashboard and Recommendation Service. |
| **Recommendation** | Timing and frequency suggestions, supporting counts, rule version, and feedback | Reads a member’s trend summary. Revalidates a recommendation when the member applies it and requests a version-checked schedule change from Activity. |

Use synchronous APIs for operations a user is waiting on, such as sign-up, habit creation, invitation acceptance, manual logging, and applying a new schedule. Use events to inform independent consumers of committed changes. Each service writes its own records. A relational transaction writes a business change and its **outbox** row together. A relay publishes the row to EventBridge and marks it sent only after successful publication. A relay crash can resend an event, so consumers use stable event or business identifiers to make repeat processing safe. [AWS database-per-service pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/modernization-data-persistence/database-per-service.html) · [AWS transactional outbox pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) · [EventBridge `PutEvents` results](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-putevents.html)

### 2.2 Transactional records and dashboard data

The proposed production design uses a Multi-AZ RDS PostgreSQL instance with service-owned schemas and separate database roles. The observed demonstration used a single-AZ instance to keep its footprint small. A shared instance keeps operating costs and administration manageable. Its connection budget and failure domain are shared, so split a service into its own database when measured load, fault isolation, or contractual requirements justify it. DynamoDB holds query-shaped Analytics projections, which can be rebuilt from authoritative records and retained change history. [AWS multi-tenant architecture models](https://docs.aws.amazon.com/solutions/multi-tenant-architectures-on-aws/) · [DynamoDB data modeling](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/data-modeling.html)

| Store and owner | Representative data | Example access |
| --- | --- | --- |
| RDS · User | `TenantMembership(tenantId, userId, role, status)` | Resolve active membership and role before issuing a tenant context. |
| RDS · Activity | `Habit`, `ScheduleVersion`, `ActivityLog`, `HabitDayCredit` | List a member’s habits, record one provider activity revision, or recompute credit for a local date. |
| RDS · Challenge | `Challenge`, `ChallengeRuleVersion`, `ChallengeInvite`, `ChallengeParticipation` | Accept an invite once and retrieve the rules and participation in effect when an activity occurred. |
| RDS · Integration | `PartnerConnection`, `PartnerReceipt`, `NormalizationResult` | Resolve an authorized provider account, deduplicate deliveries, and retrieve the receipt for processing. |
| RDS · Recommendation | `Recommendation`, `RecommendationFeedback` | Read or apply a recommendation tied to a member, habit, and schedule version. |
| DynamoDB · Analytics | Member trend and streak items keyed by tenant and user, with sort keys such as `HABIT#h_21#DAY#2026-11-17` | Query a selected habit’s date range and current streak without scanning other members’ records. |
| DynamoDB · Analytics | Challenge/member day items and periodic challenge or cohort summaries keyed by tenant and challenge | Query a participant’s progress and authorized cohort totals from separate, bounded views. |

Tenant-owned rows carry a tenant ID. Foreign keys and uniqueness constraints include it where relevant. The implemented APIs and background workers validate tenant scope using verified identity, service roles, or authorized connections; separate database roles limit service access. PostgreSQL row-level security and setting scope per transaction are proposed hardening for a future pooled-table deployment, not a control verified in this implementation. DynamoDB keys include tenant scope, and Analytics authorizes access before constructing keys. Challenge authorization governs reads of a private challenge’s projections. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · [AWS DynamoDB multi-tenancy and partition design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/data-modeling-blocks.html)

### 2.3 Scheduling, credit, and corrections

Activity stores the UTC occurrence time, the IANA time zone in force for the habit, the resulting local date, and the schedule version. Edits take effect prospectively. A streak advances for each completed scheduled day and breaks when a scheduled day closes without credit. Unscheduled days leave the streak unchanged. A late or corrected activity recalculates affected days and can revise the streak. Challenge credit uses the challenge’s own local date, its versioned rules, and the participation effective at the occurrence time. For the worked challenge, a qualifying event received within 48 hours of occurrence can earn credit after delayed sync. An organizer can audit corrections to previously credited days. [IANA Time Zone Database](https://www.iana.org/time-zones) · [RFC 5545 calendar recurrence](https://www.rfc-editor.org/rfc/rfc5545.html)

A repeat delivery with the same connection and delivery ID maps to one receipt. A provider activity ID identifies the workout across deliveries and revisions. Activity applies the latest revision once for each connection and provider activity. A manual log and a wearable record can both remain in the history with their source shown. Habit and challenge credit still cap at one point per eligible day. If a correction changes a workout’s duration, date, or deletion status, Analytics recomputes the affected buckets from the latest eligible contributions. It retains a version per activity and uses conditional writes or transactions to prevent a duplicate or older event from increasing an aggregate again. [DynamoDB transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transactions.html)

### 2.4 Explainable recommendations

Recommendation evaluates the member’s own recent history. In the initial design, a timing comparison uses completed and scheduled opportunities within each local-time window. A window qualifies after at least five scheduled opportunities, and a suggested time needs a completion rate at least 20 percentage points above the current window. When only completion timestamps are available, the interface can show observed counts by time of day without inferring a success rate. A separate frequency rule can suggest reducing the number of scheduled days if weekly completion falls below the current target over four consecutive weeks. These thresholds are proposed and can be adjusted after validation.

For example, if Mira completed six of eight walks scheduled in the morning and three of eight in the evening, the card can show that history and offer a 7:15 a.m. schedule. The difference describes an observed pattern. Applying the suggestion sends a version-checked change to Activity and gives the schedule a new effective date. The member can also dismiss it. HabitLoop stores the supporting counts and the rule version so a recommendation can be reproduced during review. [Gedikli et al., “How should I explain?”](https://web-ainf.aau.at/pub/jannach/files/Journal_IJHCS_2014.pdf)

## 3. Session 2 · Frontend design

### 3.1 Routes, forms, and state

The SvelteKit Node application renders signed-in pages and calls private service APIs on behalf of the member. Each server form action validates the submitted fields, verifies the session and active membership, and checks permission for the specific resource. Form errors keep the user’s input visible and explain how to correct it. Use `use:enhance` for pending feedback and page refresh while retaining native form submission. Server calls from an action derive tenant and member identity from the authenticated context. [SvelteKit routing](https://svelte.dev/docs/kit/routing) · [SvelteKit form actions](https://svelte.dev/docs/kit/form-actions)

| Route | Reads and displays | Server action or interaction |
| --- | --- | --- |
| `/onboarding` | Sign-up state, eligible communities, and local time-zone choice | Create the profile, select an authorized tenant, and proceed to habit setup. |
| `/dashboard` | Authoritative recent activity, derived streak and challenge totals, and summary timestamp | Create a habit or log a completion. Use the Activity response to show the accepted log. |
| `/challenges` | Tenant-public challenges, member challenges, and incoming invites | Join an eligible public challenge or accept a scoped private invite. |
| `/integrations` | Provider tiles, consent and link state, and latest successful sync | Begin linking and redirect to the provider. A server callback verifies the link and completes it through Integration. The member can disconnect. |
| `/recommendations` | Timing or frequency suggestion, supporting history, and current schedule | Apply through a version-checked action or dismiss. Show a conflict and reload the current schedule if the suggestion is stale. |
| `/api/dashboard/summary` | Authenticated, tenant-scoped dashboard projection, freshness time, and version | Read endpoint for background refresh. |

Use Svelte 5 `$state` for page-local interaction, such as a selected date range, a submission in progress, or a retry status. Use `$derived` to compute display values from loaded data, such as a completion percentage and UI labels. The SvelteKit server load result carries authoritative page data. Store request-specific identity and tenant state in the request context and session, and reset member-local component state when the tenant changes. [Svelte runes](https://svelte.dev/docs/svelte/what-are-runes) · [SvelteKit state management](https://svelte.dev/docs/kit/state-management)

### 3.2 Reusable components and screen wireframes

The implementation uses Lit for reusable presentation components. An activity summary shows today’s habit and streak status, a challenge card displays eligibility and progress, a partner tile shows consent and sync state, and a trend chart renders date-based figures. The parent SvelteKit page owns routing, forms, data loading, and mutations. Render essential text, chart values, and action controls in the initial Svelte response, then enhance the screen with Lit charts and presentation widgets in the browser. This keeps the active habit, challenge state, and form controls accessible during slow loading. [Lit component overview](https://lit.dev/docs/components/overview/) · [Lit server rendering notes](https://lit.dev/docs/v2/ssr/overview/)

Use labeled controls, keyboard-visible focus, text alternatives for charts, and status messages that assistive technologies can announce without moving focus. If a refresh fails, show the last successful snapshot and provide a retry action. Integration errors distinguish reconnecting a revoked connection from waiting for late data. [WCAG status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)

### 3.3 Dashboard freshness

After a successful manual log the page displays the canonical result returned by Activity, then refreshes the dashboard summary. While Analytics is applying the event, a member can see the saved record with progress marked **Updating**. The response carries a projection version and last-updated timestamp. For a wearable event, the first release refreshes the active dashboard every 15 seconds while its tab is visible and refreshes immediately when the member returns to it. Pages visited after a device sync load the latest authorized summary from the server.

If testing shows that polling fails the freshness objective or drives excessive read traffic, use authenticated server-sent events to notify an open dashboard when a new projection is committed. In that design, the browser fetches the updated summary on notification and falls back to polling if the stream is unavailable. The notification must reach clients across ECS tasks, preserve tenant scope, and support reconnect using a projection version. [MDN Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) · [MDN server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)

## 4. Session 3 · AWS deployment and security

### 4.1 Network and deployment topology

![Verified regional AWS architecture: API Gateway, private S3 asset delivery, VPC Link to an internal ALB, private ECS services, and data and event services.](architecture/03-aws-deployment.svg)

*Figure 3. Verified demonstration topology, observed on 19 December 2026. The optional CloudFront design remains separate in `architecture/03-aws-cloudfront-design.svg`.*

The live public HTTPS entry point is a regional API Gateway HTTP API in Mumbai. Static routes read immutable frontend objects from a private S3 bucket through a scoped asset-reader Lambda. The default dynamic route uses an API Gateway VPC Link to an **internal** Application Load Balancer in the VPC's public subnets. The internal ALB accepts HTTP on port 80 from the VPC-link security group, then routes web requests to port 3000 and webhook requests to port 8080. Both target groups use private IP targets; each had one healthy target at verification.

The Foundation VPC spans two Availability Zones with two public, two application, and two isolated data subnets. Public subnets route through an Internet Gateway; application subnets use one NAT Gateway for controlled outbound access; data subnets have local routes. Security groups permit the VPC Link to the internal origin on port 80, the origin to app targets on the required ports, and the application tier to PostgreSQL on port 5432. The data network ACL allows database and return traffic, followed by deny rules.

An earlier internet-facing ALB remains provisioned from the original delivery path with restricted security-group ingress. It is not the API Gateway origin and is retained for later cleanup review. Its eventual removal has not been performed.

The assignment asks for S3 frontend hosting with global low-latency delivery. The demo meets the S3 hosting requirement but does **not** meet the global edge-delivery portion: CloudFront access was declined for this account pending additional billing history. No CloudFront distribution serves the deployment. Regional API Gateway provides HTTPS and browser caching for versioned assets, but it does not provide CloudFront global edge caching or worldwide points of presence. The CloudFront diagram is the proposed target for an eligible account; the regional deployment is the verified alternative and its delivery limitation remains explicit.

![Sanitized API Gateway VPC Link status and subnet placement.](deployment/evidence/03-api-vpc-links.png)

*Figure 4. Reviewed AWS Console evidence for the available VPC Link. Identifiers are masked in the shareable evidence image.*

### 4.2 Deployment, configuration, and access

- **ECR and ECS.** Publish scanned container images to private ECR, pin ECS task definitions to image digests, and deploy stateless services across two AZs. Configure health checks, rolling deployments, and rollback on deployment failure. Upload new versioned static assets before deploying server tasks that reference them. Retain previous assets and compatible database schema during rollback. [ECR image scanning](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-scanning.html) · [ECS deployment failure detection](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-failure-detection.html)
- **Auto Scaling.** Scale web and synchronous service tasks from CPU, memory, or measured requests per target. Scale Activity and Analytics workers independently using queue backlog per running task, with maximum task counts fitted to RDS connection capacity and downstream quotas. Track oldest-message age to see when queueing threatens the freshness target. [ECS service Auto Scaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html) · [ECS queue-based scaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-autoscaling-queue.html)
- **Secrets and configuration.** Use Secrets Manager for database credentials and partner signing material. Keep non-secret settings such as feature flags, service URLs, and log levels in deployment configuration, Parameter Store, or task environment variables. Version configuration independently of images. Rotate credentials and refresh running tasks when task-start injection is used. [ECS Secrets Manager integration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html)
- **Least privilege.** Give ECS separate execution and application roles. Grant each application role only the queues, tables, event bus, or secrets it uses. Analytics receives access to its own DynamoDB projections, while the Activity worker receives its queue and database access. Restrict EventBridge target permissions to the intended Lambda or queues, and scope Lambda to Integration resources. Service IAM and database access work together with application authorization. [ECS task IAM roles](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html)

### 4.3 Monitoring and recovery

CloudWatch collects ECS and Lambda logs and combines them with ALB, EventBridge, SQS, RDS, and DynamoDB metrics. Attach request and event correlation IDs so operators can follow an accepted activity across services. Redact tokens, secret headers, raw wearable payloads, and unnecessary personal data. Use a shared dashboard for core APIs and a pipeline dashboard for receipt-to-projection freshness. [CloudWatch recommended alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html) · [EventBridge delivery monitoring](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-monitoring-events-best-practices.html)

| Signal | What operators check |
| --- | --- |
| API latency and failures | ALB target latency, 5xx rate, unhealthy targets, recent releases, and downstream query latency. |
| Authentication issues | Changes in sign-in failure rates, denied tenant access, and invalid partner deliveries. Correlate by route and reason using redacted metadata. |
| Queue depth and processing delay | Visible messages, age of the oldest message, and receipt-to-projection time for Activity and Analytics. Check consumer capacity and provider throttling. |
| Task restarts and Lambda failures | Unexpected ECS task stops or replacement storms, target health, Lambda errors and throttling, and exhausted retries. |
| Database pressure and recovery | RDS connections, storage, failed transactions, and failover events. Watch DynamoDB throttles and verify that a restored dashboard projection matches canonical data. |

Use separate failure destinations for EventBridge target delivery, Lambda asynchronous execution, and SQS consumer retries. Investigate the relevant failure before replaying. Replay resumes through the same tenant, revision, and idempotency checks as live processing. Back up RDS with point-in-time recovery enabled, rehearse restore and failover, and keep a procedure to rebuild DynamoDB projections from scoped authoritative history. [EventBridge retries and dead-letter queues](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-retry-policy.html) · [Lambda asynchronous error handling](https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html) · [RDS backup and restore](https://docs.aws.amazon.com/AmazonRDS/latest/gettingstartedguide/managing-backup-restore.html)

## 5. Verified demonstration walkthrough

The deployed walkthrough used an administrator-created synthetic Cognito identity with email delivery suppressed and its existing `NY-runners` community. It did not register a new cloud user or create a new community. This cloud fixture is distinct from the regular local sign-up flow.

A guarded import supplied nine synthetic completions across sixteen previous scheduled days for the recommendation demonstration. The recommendation screen showed six of eight morning opportunities completed and three of eight evening opportunities completed, then proposed 07:15. Applying it created schedule version 3 effective on 20 December 2026 in `America/New_York`; the earlier schedule versions remained available to the history calculation.

The member joined a synthetic walking challenge and logged a completion. A signed simulated wearable delivery returned HTTP 202. Retrying that delivery returned HTTP 200 with `duplicate: true`; the dashboard and the selected cohort card showed one daily credit. During Phase 2, the CloudWatch correlation sequence was observed as `PartnerActivityReceived.v1`, `PartnerActivityNormalized.v1`, and `ActivityRecorded.v1`. A later verification query found no matching retained log entries, so the event sequence is a historical walkthrough result rather than a currently re-queryable log.

![A single joined challenge card showing one participant and one credited day.](review/cloud/11-cloud-cohort.png)

*Figure 5. Clean, single-card cohort evidence from the synthetic challenge.*


The walkthrough also showed pending, missed, and completed habit states, wearable consent/connection, cohort totals, and the recommendation application confirmation. The cohort still contains multiple same-name synthetic challenge rows from recovery attempts; the published evidence selects one joined card and does not imply that only one challenge exists.

![The recommendation evidence and applied schedule confirmation.](review/cloud/12-cloud-recommendation.png)

*Figure 6. The recommendation shows six of eight morning opportunities and three of eight evening opportunities, with a 07:15 suggestion. The schedule application confirmation is available in the companion walkthrough evidence.*

Verified stack status, live routes, network facts and limits are recorded in [`deployment/verification-2026-12-19.md`](deployment/verification-2026-12-19.md). Reviewed shareable Console captures are indexed in [`deployment/evidence/README.md`](deployment/evidence/README.md); raw Console images and recordings remain private.

## 6. Scalability, trade-offs, and validation

Capacity and service-objective figures in this section are proposed planning targets unless explicitly labeled as an observed demo result. The AWS demonstration ran at small single-task capacity; it was not load-tested.

### 6.1 Illustrative capacity and service objectives

Assume 20,000 daily active connected members and four provider notifications per member per day. This produces 80,000 notifications per day, or about 0.93 per second on average. If 20% arrive in a five-minute sync window, intake sees about 53 per second before retries or redelivery. An Activity processing stage that sustains 40 events per second for that window would accumulate about 4,000 queued messages. At the average continuing arrival rate it would then take about 102 seconds to clear them. This example shows how healthy intake can coexist with delayed progress. Use the burst scenario to test capacity for at least 70 events per second through the downstream stages, then confirm headroom under simultaneous manual activity and redelivery. [Queue-based load leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling) · [Amazon SQS CloudWatch metrics](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html)

| Proposed pilot objective | Measurement |
| --- | --- |
| Confirm 95% of valid manual logs within one second under the modeled load | Time from server request receipt to durable Activity success response. |
| Show 95% of accepted, qualifying partner events in the active dashboard within 60 seconds | Time from durable Integration receipt through normalization, Activity, Analytics, and the next foreground refresh. Measure provider-side sync delay separately. |
| Detect backlog growth before it dominates the 60-second budget | Watch oldest-message age and receipt-to-projection latency. Trial an alert at 30 seconds of oldest-message age sustained for two minutes, and tune against traces and historical load. |
| Recover the transactional store after an accidental data deletion | Rehearse point-in-time restoration with a recovery point objective of five minutes and a recovery time objective of 60 minutes for the pilot dataset. Measure recoverable data and time to resume writes during the drill. |

Dashboard reads can be larger than event writes. For example, 2,500 open dashboards polling every 15 seconds can generate about 167 summary requests per second. Poll visible tabs only and use version-aware refresh to limit response payloads. Evaluate push notifications when the observed request load or freshness requirement justifies the fan-out infrastructure. If a large challenge concentrates writes on one aggregate key, keep member progress on distributed keys and roll up totals periodically. Introduce write sharding only where measurements show hot partitions. [DynamoDB partition design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-uniform-load.html) · [DynamoDB write sharding](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-sharding.html)

### 6.2 Design trade-offs

| Decision | Benefit | Cost and when to revisit |
| --- | --- | --- |
| Pooled tenant infrastructure | Shared capacity keeps the pilot affordable, while tenant scoping and database policies protect each tenant’s records. | A busy tenant can exhaust shared capacity. Revisit dedicated storage or workers for unusually large tenants or contractual isolation requirements. |
| EventBridge with asynchronous workers | Intake can confirm a durable receipt while independent workers process bursts and update summaries. | Delivery may repeat, and totals can lag. Maintain outbox monitoring, retry budgets, version checks, and replay procedures. |
| RDS plus DynamoDB | Transactions protect authoritative records. Key-based dashboard views can be refreshed at high read volumes. | Two models need reconciliation, observable freshness, and a rebuild strategy. |
| Separate network tiers | Public traffic enters through controlled endpoints, and database access stays within the data tier. | Multiple network boundaries raise the cost of tracing connectivity failures. Correlate edge, ALB, service, and queue telemetry. |
| Explainable rules for recommendations | Members can inspect the evidence and choose whether to change a schedule. | Sparse or inconsistent history limits coverage. Expand the model only after enough data and feedback are available. |

### 6.3 Acceptance and design validation

| Scenario | Expected outcome and evidence |
| --- | --- |
| Manual activity and wearable delivery for the same local day | Both sources are traceable in activity history. The qualifying habit and challenge each gain one daily credit. Repetition returns the existing result for the same submission or provider revision. |
| Forced duplicate, correction, and older delivery | One canonical revision survives. A duration correction or deletion adjusts the affected day. An older revision cannot restore deleted credit. |
| Spoofed delivery, revoked connection, or invalid schema | Integration prevents the event from becoming an activity. A redacted reason is visible in metrics or logs. Valid events from other providers continue processing. |
| Relay stops after RDS commit or after publish | The pending row is published on recovery. If a message is sent twice, Activity and Analytics converge to the same result. |
| Temporary provider outage or a worker repeatedly fails | Retries follow configured limits. Exhausted work reaches its defined failure destination. Replay is traceable and produces no duplicate score. |
| Invite expires, is reused, or is submitted by another member | Challenge refuses ineligible access. A retry by the accepted member can return the existing participation without incrementing membership. |
| Member attempts cross-tenant API calls, exports, and dashboard reads | The resource stays inaccessible. Test authorization in SvelteKit and downstream services, then test storage policies using the restricted runtime roles. |
| Time-zone change, DST boundary, or late backfill | Historical credits keep recorded dates and schedule versions. Challenge eligibility uses its configured time zone and 48-hour receipt rule. |
| Analytics lags or a summary fetch fails | Manual completion remains visible. The last derived totals show their freshness or updating status and catch up when the projection becomes available. |
| Schedule changes after a recommendation is issued | Applying the stale recommendation returns a conflict. The route reloads the current schedule and shows the available next action. |
| Load burst, interrupted deployment, or RDS recovery drill | Record API latency, oldest queue age, accepted-to-visible time, redrive totals, rollback behavior, and restore measurements against the proposed targets. |

## 7. Conclusion

HabitLoop can support routine habit tracking and optional wearable integrations while keeping community and member data within verified tenant boundaries. The proposed design gives Activity one authoritative write path, gives Analytics independent read models, and keeps the user informed when the dashboard is catching up. The walking challenge illustrates that the same scoring rules apply whether Mira logs a walk herself or imports it from a provider.

The first validation priorities are tenant isolation, duplicate and correction handling, event-to-dashboard freshness during a realistic sync burst, and recovery after a failed deployment or data restore. Those results would guide decisions about worker capacity, dashboard push updates, retention, and isolation for larger tenants.

## 8. Case-study deliverables and project artifacts

The eight assignment deliverables are represented by these repository artifacts:

| # | Deliverable | Location / state |
| --- | --- | --- |
| 1 | Application source repository | HabitLoop source and the submitted revision are available in the [public repository](https://github.com/jagdeep1024/NAGP-Case-study-Habitloop). |
| 2 | Architecture overview | Root [`README.md`](../README.md) and diagrams in `documentation/architecture/`. |
| 3 | Docker Compose setup | [`SETUP.md`](SETUP.md). |
| 4 | API specifications | Six OpenAPI 3.1 JSON files in `documentation/api/`. |
| 5 | Reproducible user walkthrough | [`USER-WALKTHROUGH.md`](USER-WALKTHROUGH.md), with the verified cloud scenario summarized in Section 5. |
| 6 | Network architecture diagram | [`architecture/03-aws-deployment.svg`](architecture/03-aws-deployment.svg); the optional CloudFront design is separate. |
| 7 | Deployment documentation and evidence | [`deployment/aws-deployment.md`](deployment/aws-deployment.md), [`deployment/requirements-alignment.md`](deployment/requirements-alignment.md), and sanitized images in [`deployment/evidence/`](deployment/evidence/). |
| 8 | 5–10 minute recorded demonstration | Root [`HabitLoop-Demonstration.mp4`](../HabitLoop-Demonstration.mp4); the companion [`HabitLoop-Video-Transcript.txt`](../HabitLoop-Video-Transcript.txt) records narration. |

The PDF edition of this case study is the repository-root [`HabitLoop-Case-Study.pdf`](../HabitLoop-Case-Study.pdf).

## 9. References and illustrative contracts

### 9.1 Selected references

- **Multi-tenant boundaries and persistence.** [AWS SaaS tenant isolation](https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/tenant-isolation.html) · [AWS multi-tenant architecture guidance](https://docs.aws.amazon.com/solutions/multi-tenant-architectures-on-aws/) · [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- **Events and read models.** [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) · [EventBridge target retries](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-retry-policy.html) · [DynamoDB data modeling](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/data-modeling.html)
- **Frontend delivery.** [SvelteKit form actions](https://svelte.dev/docs/kit/form-actions) · [SvelteKit Node adapter](https://svelte.dev/docs/kit/adapter-node) · [Svelte runes](https://svelte.dev/docs/svelte/what-are-runes) · [API Gateway private integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-private.html) · [CloudFront private S3 origins](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)
- **Fitness integration examples.** Garmin demonstrates push and ping/pull, Strava documents notifications for activity changes and revocation, and the AWS Equinox case study shows how a fitness event can become member-facing feedback. HabitLoop adapts those ideas to a web-based partner integration and community challenge. [Garmin Activity API](https://developer.garmin.com/gc-developer-program/enterprise/activity-api/) · [Strava webhooks](https://developers.strava.com/docs/webhooks/) · [Equinox connected fitness case study](https://aws.amazon.com/solutions/case-studies/equinox-case-study/)

### 9.2 Example service API contract

These endpoints represent service contracts used by the SvelteKit server. The session or internal service identity supplies authorized tenant and member context. Example IDs and data are synthetic.

| Operation | Interface | Expected result |
| --- | --- | --- |
| Create a habit | `POST /habits` with name, local schedule, time zone, and completion rule | `201 Created` with the habit ID and schedule version. |
| Log a walk | `POST /habits/h_21/completions` with an `Idempotency-Key` and the fields below | `201 Created` with a canonical activity ID and credited local date. Reusing the key for the same request returns the original result. Changing the request under the same key returns a conflict. |
| Accept an invite | `POST /challenge-invites/inv_15/accept` | Participation ID and join state after the Challenge Service verifies the invite. |
| Start linking a provider | `POST /partner-connections/simulated-wearable/link` | A URL for the consent flow and a short-lived linking state bound to the session. |
| Apply a timing suggestion | `POST /recommendations/rec_03/apply` with expected schedule version | Activity returns the new schedule version or a conflict requiring refresh. |

**Example body for the manual walk on 16 November**

```json
{
  "occurredAt": "2026-11-16T12:20:00Z",
  "durationMinutes": 32
}
```

### 9.3 Example event contract

Every application event carries a stable ID, a schema version, verified tenant scope, and a correlation ID. `PartnerActivityReceived.v1` points to a stored receipt. `PartnerActivityNormalized.v1` carries the normalized provider reference, revision, operation, occurrence time, initial receipt time, and measurements. `ActivityRecorded.v1` and `ActivityCorrected.v1` carry canonical activity information. The example shows the canonical event detail for the wearable walk on 17 November, after Activity accepts it.

```json
{
  "eventType": "ActivityRecorded.v1",
  "eventId": "evt_act_107_r1",
  "schemaVersion": 1,
  "correlationId": "corr_walk_107",
  "tenantId": "northside-walkers",
  "memberId": "m_08",
  "habitId": "h_21",
  "activityId": "act_107",
  "activityVersion": 1,
  "source": "wearable",
  "occurredAt": "2026-11-17T12:15:00Z",
  "sourceReceivedAt": "2026-11-17T12:19:00Z",
  "recordedAt": "2026-11-17T12:19:05Z",
  "habitDate": "2026-11-17",
  "habitTimezone": "America/New_York",
  "scheduleVersion": 1,
  "activityType": "walk",
  "durationMinutes": 35
}
```

Analytics uses the canonical activity ID and version to recognize later corrections. It gets challenge rules and participation through versioned Challenge events or its authorized Challenge API. Occurrence time determines eligibility and challenge-local date. Initial receipt time determines whether the activity arrived within the scoring window, and recorded time helps measure processing delay.

## 10. Actual implementation and verification

HabitLoop was implemented as a runnable TypeScript application with a SvelteKit web frontend and six Fastify services. Docker Compose starts the entire local stack. Each service runs in a separate container from a shared application image, with its own entry point and health check. The browser reaches SvelteKit on `localhost:3000`, and the services and data stores communicate on the private Compose network.

### 10.1 What runs locally

| Component | Implemented behavior |
| --- | --- |
| **Web application** | SvelteKit renders onboarding, dashboard, challenge, integration, and recommendation pages. Server form actions handle changes. Svelte 5 runes manage page state, and Lit components present activity summaries, challenge cards, partner status, and trends. |
| **User Service** | Manages sign-in, sessions, profiles, and community membership. It issues short-lived service tokens based on the member’s active community and role. |
| **Activity and Challenge services** | Store versioned habit schedules and accepted walks. Challenge checks tenant visibility, invitation recipient and expiry, and participation. A manual submission key allows a safe retry and returns a conflict if the same key is reused with different activity data. |
| **Integration Service** | Links the simulated wearable to a selected habit after consent. It verifies signed notifications, stores receipts, normalizes provider activity, and handles duplicate deliveries, corrections, deletions, and disconnects. |
| **Analytics and Recommendation services** | Analytics recomputes member summaries from accepted activity logs and challenge participation. Recommendation uses scheduled and completed opportunities to explain timing or frequency suggestions. Applying a suggestion creates a new schedule version effective on the next local day. |

PostgreSQL 17 stores the transactional records in service-owned schemas. Separate database roles limit access by service, and the APIs and queries apply tenant and member scope. DynamoDB Local stores versioned dashboard projections keyed by tenant and member. The setup container applies migrations and initializes the queues and projection table before the application starts. It also seeds the local demo once. Both stores use named volumes so data survives a normal Compose shutdown and startup.

### 10.2 How a saved walk reaches the dashboard

The Activity, Integration, and Challenge services write their business changes and relevant outbox records in the same PostgreSQL transaction. In the local stack, outbox relays publish to pg-boss queues. The simulator sends a signed notification to Integration, which acknowledges it after committing the receipt. A normalization job turns that receipt into Activity work. Activity checks the provider activity ID and revision before storing a new or corrected log. Both the manual and wearable paths publish committed activity events for Analytics.

The Analytics worker retrieves the current Activity and Challenge records and recomputes the member’s summary. Manual and imported walks can both appear in recent activity. Challenge scoring still grants a single credit for each qualifying challenge-local day. The dashboard shows the saved manual log immediately and marks progress as updating while the projection catches up. It refreshes every 15 seconds while visible and also provides a **Refresh progress** action. The local queues retry failed jobs and route exhausted attempts to dedicated failure queues.

### 10.3 Reproducing the walking-challenge demo

With Docker running, start the application from the case-study directory.

```sh
docker compose up --build --wait
```

1. Open `http://localhost:3000` and sign in with a seeded local account described in [`SETUP.md`](SETUP.md). The local setup includes separate communities for tenant-isolation checks; do not publish demo credentials in this report.
2. In **Challenges**, accept the **Northside 30-Day Walk** invitation. In **Dashboard**, create a walking habit or use **Daily walk** and log a walk of at least 30 minutes.
3. In **Integrations**, select a habit, approve the simulated wearable, and copy the account identifier shown on the setup screen. Send a synthetic walk with the included simulator.

   ```sh
   docker compose run --rm demo partner \
     --account ACCOUNT_FROM_INTEGRATIONS --scenario success
   ```

4. Refresh the dashboard to see the wearable log alongside the manual log. The simulator also provides duplicate, correction, deletion, and invalid-signature scenarios.
5. In **Recommendations**, review the 7:15 a.m. suggestion for **Daily walk**. The seeded history shows six of eight completed morning opportunities and three of eight evening opportunities. Applying the recommendation updates the schedule prospectively.

### 10.4 Verification results and AWS deployment

| Check | Observed result |
| --- | --- |
| Fresh container build and startup | Built the image and started a new Compose project on ARM64 Linux. Setup completed successfully, and the web app and all six backend services passed health checks. |
| Browser workflows | Four Playwright tests passed for registration, habit states, duplicate delivery, recommendation application, cross-tenant challenge access, and expired invitations. |
| Domain rules | Five tests passed for local dates and daylight saving, single credit with both log sources, correction effects, challenge eligibility and late delivery, and recommendation thresholds. |
| Retry and persistence | A manual retry returned the original activity ID. A changed payload under the same key returned a conflict. During a temporary Challenge Service outage, the Analytics job entered retry and completed after recovery. The activity record and DynamoDB projection remained available after Compose shutdown and startup with the same volumes. |

The AWS demonstration was deployed and exercised in Mumbai. Delivery, Foundation, Migration, and Workloads reported `UPDATE_COMPLETE`; the VPC Link was available and `/health` returned HTTP 200. `/review`, `/login`, and the login CSS returned HTTP 200. The internal ALB's HTTP :80 listener served healthy IP targets on ports 3000 and 8080. All seven Fargate services were active at 1 desired / 1 running task during the verified snapshot. These are point-in-time observations, not load or uptime measurements.

The Workloads image and S3 frontend assets came from the earlier immutable release. Migration revision 2 used a later image that included a parser adjustment for the synthetic history fixture. Do not treat the migration task image as the image currently deployed to all services.

The demo AWS resources remain provisioned for this submission; teardown was not performed. The AWS account remained on the Free plan; CloudFront remains unavailable pending billing-history eligibility. See `deployment/aws-deployment.md` and `deployment/verification-2026-12-19.md` for operational details and limits.
