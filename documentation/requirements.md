# Case-study requirements and implementation map

The following preserves the supplied case-study Session 1/2/3 bullets and end-to-end flow, then maps each item to the local implementation and observed demo evidence. The original brief and eight submission deliverables are kept privately under `jagdeep/`; this public guide omits internal contact and submission-form details.

## Session 1: Microservices Design

- **User Service for authentication and tenant-aware profile data.** Implemented by the User service, Cognito in the AWS profile, local synthetic accounts, tenant membership and short-lived tenant-scoped service tokens. See [backend design](application/backend.md#service-boundaries) and [OpenAPI contracts](api/README.md).
- **Activity Service for habit setup and schedule rules.** Implemented by Activity with versioned schedules, local-time occurrence states, explicit missed markers and canonical completion logs. See [user walkthrough](USER-WALKTHROUGH.md).
- **Challenge Service for communities, invites, and participation.** Implemented with public/private challenges, challenge invitations, membership and cohort-access checks. The User service also lets an organizer issue a one-time community invite code that expires after seven days; onboarding consumes it when adding a member.
- **Integration Service for wearable or partner event ingestion.** Implemented as a simulated provider with consent, timestamped HMAC-SHA256 validation, receipt idempotency, revisions and delete handling. The external provider is a demo simulation.
- **Analytics Service for completion trends, cohort insights, and streaks.** Implemented as a scoped projection rebuilt from authoritative Activity/Challenge facts; member summaries and challenge contributions use DynamoDB in AWS and DynamoDB Local in Compose.
- **Recommendation Service for frequency and timing optimization.** Implemented with evidence thresholds and version-checked schedule apply/dismiss actions. Phase 2 observed morning 6/8 versus evening 3/8, a 07:15 proposal and schedule version 3 effective 20 December 2026 in America/New_York.

## Session 2: Frontend Design

- **SvelteKit routes for onboarding, dashboard, challenge feed, integrations, and recommendations.** Implemented as SvelteKit server routes. AWS adds Cognito authorization start/callback routes. See [frontend design](application/frontend.md).
- **Reusable Lit or Stencil components for activity summaries, challenge cards, partner connection tiles, and chart widgets.** Implemented with Lit custom elements `hl-summary`, `hl-challenge`, `hl-partner` and `hl-trend`.
- **Form actions for creating activities, accepting challenge invites, and linking external integrations.** Implemented as SvelteKit server actions. Server-side service calls enforce tenant context and do not expose internal keys to the browser.
- **Dynamic dashboard updates after each activity log or external device event.** Implemented through an immediate action response plus refreshed Analytics projection; wearable events travel through the asynchronous pipeline. The dashboard exposes an explicit refresh and polls while active.
- **A recommendations page that makes timing suggestions visible and actionable.** Implemented with comparison evidence and an apply/dismiss form. Applying a suggestion creates a new effective-dated schedule version.
- **Rune based application state management.** Implemented with Svelte 5 `$state`, `$derived` and `$effect` for the dashboard view state and refresh lifecycle.

## Session 3: AWS Deployment and Security

- **Amazon S3 for hosting and globally distributing the frontend application with low-latency access.** The compiled immutable frontend assets are in private S3 and served through a scoped asset-reader Lambda. **Adjustment:** AWS denied CloudFront access pending billing-history requirements; the deployed API Gateway endpoint is regional and does not provide global edge caching. CloudFront remains an optional CDK profile, not the deployed path. See [requirements alignment](deployment/requirements-alignment.md).
- **Separate VPC segments for public access, application workloads, and data services to enforce network isolation and security boundaries.** Implemented with public, private application and isolated data subnets across two Availability Zones; see the [AWS diagram](architecture/03-aws-deployment.svg) and [verification record](deployment/verification-2026-12-19.md).
- **Application Load Balancer (ALB) in public subnets to route traffic securely to backend services running in private subnets.** The API Gateway VPC link targets an internal ALB in the VPC public subnets; the ALB routes to private ECS task IPs. A legacy internet-facing ALB remains active with restricted ingress pending later cleanup review.
- **Amazon ECS for deploying and managing containerized microservices, with Auto Scaling to handle varying user activity and workload demands.** Six API services plus the SvelteKit web service run as Fargate services; CPU/queue scaling policies are configured. CLI verification observed 7 active services and 7 running tasks.
- **Amazon ECR as a private container registry for storing and managing service images securely.** Implemented with an immutable ARM64 image in the private ECR repository. The current migration-only parser fix was deployed as tag `habitloop-demo-20261219-02`; the Workloads services and static assets were originally deployed from the preceding image, as explained in [AWS deployment notes](deployment/aws-deployment.md).
- **Amazon RDS for transactional application data and Amazon DynamoDB for event-driven, high-throughput access patterns and aggregated analytics data.** Implemented with PostgreSQL service schemas/roles and DynamoDB member/challenge projections. RDS availability, PostgreSQL 17.9, db.t4g.micro, encryption and private reachability were observed. DynamoDB key schema is `pk`/`sk`; the AWS API returned no SSE description, so table encryption status remains unverified in the CLI record.
- **AWS EventBridge and AWS Lambda for event-driven automation such as integration event processing and asynchronous workflows.** Implemented with transactional outboxes publishing to EventBridge, the Normalizer Lambda handling partner events, and SQS-backed Activity/Analytics workers. CLI verified the NormalizeArrivals rule is enabled.
- **AWS Secrets Manager and application configuration management (ConfigMaps/environment variables) to keep secrets and configuration separate from application code and container images.** Workload credentials and provider/session keys are supplied through Secrets Manager and environment configuration. No secret values belong in documentation or screenshots.
- **IAM roles with least-privilege permissions for each service to ensure secure access to data and AWS resources.** Roles are separated by ECS service and Lambda function. CLI inspection found some wildcard resources in the inline policies, so the implementation does not claim every policy statement is fully resource-scoped; see verification notes.
- **Security Groups, Network ACLs, private subnets, and HTTPS/TLS encryption to protect application traffic and minimize exposure.** Public HTTPS terminates at API Gateway. The VPC link reaches the internal ALB over port 80 inside the VPC; the data NACL constrains database/return traffic, SGs scope service ports, and RDS connections use TLS. The legacy internet-facing ALB remains restricted.
- **Amazon CloudWatch for centralized logging, metrics, dashboards, and alerts on latency, API failures, authentication issues, queue depth, and service restarts.** Application/task-state log groups, alarms, and a 10-widget dashboard are deployed. Access-log delivery was observed; a fresh search for the historical Phase 2 correlation returned no matching log entries, so the earlier captured trace is historical evidence only.

## End-to-End Flow

1. **User signs up and creates a habit.** Local Compose supports registration and onboarding; AWS uses Cognito with an operator-created synthetic identity for the demo.
2. **The user joins a challenge and optionally connects a wearable device.** Challenge membership and simulated wearable consent are implemented.
3. **Wearable events are received by the Integration Service and stored in RDS.** Signed receipts/connections are stored in the Integration service schema; raw provider activities are normalized before becoming canonical Activity records.
4. **EventBridge triggers Lambda to validate, enrich, and normalize incoming partner events.** In this design, the Integration webhook validates signature/timestamp first; EventBridge invokes the Normalizer Lambda, which normalizes accepted partner receipts. It is not a public webhook in Lambda.
5. **Valid events are stored as activity logs.** Activity records manual and normalized wearable logs with idempotent receipt/revision handling.
6. **Analytics summarizes consistency and challenge progress and stores data in DynamoDB.** Member summaries and per-member challenge contributions are scoped and recomputed from authoritative facts.
7. **Recommendation Service suggests improved schedules and activity timing.** It evaluates completion windows and applies schedule changes as new versions effective the following local date.
8. **CloudWatch collects logs, metrics, and operational events from ECS workloads and Lambda functions.** Dashboards/alarms and service logs are deployed; correlation-trace retention is not currently verified.

## Evidence and submission status

- The public source repository is [NAGP-Case-study-Habitloop](https://github.com/jagdeep1024/NAGP-Case-study-Habitloop), with related application, infrastructure and documentation commits.
- [Local setup](SETUP.md), [walkthrough](USER-WALKTHROUGH.md), [API contracts](api/README.md), diagrams and deployment notes are available under this documentation folder.
- Cloud verification and Console evidence are indexed in [the deployment guide](deployment/aws-deployment.md), [verification record](deployment/verification-2026-12-19.md), and [shareable screenshot index](deployment/evidence/README.md).
- The root video and transcript are [HabitLoop-Demonstration.mp4](../HabitLoop-Demonstration.mp4) and [HabitLoop-Video-Transcript.txt](../HabitLoop-Video-Transcript.txt); the case-study report and export are [case-study.md](case-study.md) and [HabitLoop-Case-Study.pdf](../HabitLoop-Case-Study.pdf).
