# AWS verification record — 19 December 2026

Sanitized read-only checks performed with the approved `habitloop-root` profile in `ap-south-1`. Account, endpoint, resource IDs and user identifiers are intentionally omitted.

## Observed output

```text
CloudFormation application stacks:
  Delivery   UPDATE_COMPLETE
  Foundation UPDATE_COMPLETE
  Migration  UPDATE_COMPLETE
  Workloads  UPDATE_COMPLETE
VPC link: AVAILABLE
Load balancers: 1 internet-facing application ALB active; 1 internal application ALB active
GET /health: HTTP 200
{"service":"web","status":"ready"}
```

The health request was made against the generated regional API Gateway HTTPS endpoint. The live API integration points to the internal ALB. Its web target was reported healthy; the deployed web and webhook target groups use IP targets and `/health` checks. The original internet-facing ALB remains provisioned with restricted ingress and is pending cleanup review.

## Additional read-only CLI checks

- **ECS:** seven services are `ACTIVE`, all Fargate, each with desired count 1 and running count 1. Seven ECS scalable targets are registered.
- **Internal ALB:** the web target group on port 3000 and webhook target group on port 8080 both use IP targets; the single registered target in each reported `healthy`.
- **RDS:** PostgreSQL 17.9, `available`, encrypted storage, not publicly accessible, and single-AZ. The DB subnet group is documented in the architecture diagram.
- **DynamoDB:** one projection table was listed. Its key schema is partition key `pk` and sort key `sk`. The CLI response did not report an SSE status, so encryption configuration was not verified in this check.
- **S3:** the delivery bucket's four account-level public-access-block settings are all `true`; 61 objects were listed, including immutable frontend assets. A fresh asset HTTP cache-header response was not rechecked in this pass; earlier deployment notes record a CSS asset HTTP 200 with immutable cache headers.
- **Normalizer and EventBridge:** the Workloads stack contains the Normalizer Lambda and the NormalizeArrivals rule; the rule was reported `ENABLED`. Lambda invocation/last-success metrics were not rechecked here.
- **Queues:** the Foundation stack defines Activity and Analytics work queues, each with its matching failure queue as its DLQ and `maxReceiveCount` 5. Both work queues and both DLQs reported zero approximate visible messages. A separate event-delivery failure queue also exists; it has no redrive policy in the returned queue attributes.
- **API logs/dashboard:** one CloudWatch dashboard is present. The Delivery stack has the access-log group resource; the latest stream returned one event on read. Stream name and event contents are omitted. This confirms recent log delivery, not full request coverage.
- **Networking:** the Foundation stack has two public, two application and two data subnets (one per tier in each of two AZs). The internal-origin security group has a port 80 ingress rule from one referenced security group, consistent with the VPC-link security group. The VPC-link security group has no ingress rules. Exact route/NACL rules and all other SG rules were not re-enumerated in this focused check.
- **Cognito / DynamoDB:** the deployed Cognito client callback path is `/auth/callback`; hostname omitted. The DynamoDB `DescribeTable` response returned `SSEDescription: null`, so table encryption status remains unverified by this API response. The HTTP API and Cognito user pool/client exist.

## Final focused checks

- **Internal ALB:** listener protocol/port is HTTP :80. The two target groups are HTTP IP targets: port 3000 has one target and it is `healthy`; port 8080 has one target and it is `healthy`.
- **Route tables:** the Foundation VPC has two public subnets associated with Internet Gateway routes, two application subnets with NAT Gateway routes, and two data subnets with local-only routes. The VPC data network ACL allows TCP 5432 inbound and ephemeral TCP 1024–65535 outbound, with a final deny-all rule in each direction; the configured peer traffic is also allowed. CIDRs and identifiers are omitted.
- **Security groups:** the VPC-link SG has no ingress. The internal ALB origin SG accepts TCP 80 from one referenced SG. The application SG accepts TCP 3000 from one referenced SG and TCP 8080 from two referenced SGs; the DB SG accepts TCP 5432 from one referenced SG. No CIDR-based ingress rule was returned for these groups.
- **Cognito:** a fresh `DescribeUserPoolClient` response confirms callback path `/auth/callback`; host omitted.
- **IAM / dashboard:** Workloads role inline policies include scoped service permissions covering ECR, Logs, Secrets Manager, SQS, EventBridge and DynamoDB. Some policies also contain wildcard resources, so this summary does not claim that every statement is resource-scoped. The deployed HabitLoop dashboard contains 10 widgets.
- **Correlation:** a fresh read-only CloudWatch search for the previously recorded demo correlation found no matching event entries in the current Workloads log groups. The earlier Phase 2 record documents the observed three-event sequence, but it could not be independently revalidated from currently retained logs in this pass.

## Additional live scaling and origin inventory

A subsequent read-only inventory of the deployed, pre-correction revision found seven scalable targets, each with minimum capacity 1; maxima were 6, 6, 4, 4, 4, 4 and 5. Seven target-tracking CPU policies used 60%; four step-scaling policies formed two scale-up/down pairs. Both internal and legacy internet-facing ALBs spanned two AZs and had HTTP :80 listeners, web (port 3000) and webhook (port 8080) IP target groups using `/health`, and one healthy target each. DynamoDB was `ACTIVE` and `PAY_PER_REQUEST`; the returned table response omitted `SSEDescription`, so encryption remains unverified. These observations are from the AWS demonstration on 19 December 2026.

## Implementation review verification

The corrected source includes API Gateway and active-ALB target 5xx/p95 latency alarms and an alarm for stopped ECS service tasks with `EssentialContainerExited` or `TaskFailedToStart` (one-off migration/setup tasks are excluded). It also adds one-time community invite codes and changes service-token verification to User-held Ed25519 private signing material with a private public-JWK endpoint. Verification of these changes consists of six passing unit tests, five passing browser tests in Docker Compose, and successful AWS CDK synthesis. The preceding AWS observations cover the demonstration revision. CloudWatch alarm actions have no notification destination configured. See [the source correction notes](aws-deployment.md#implementation-review-and-corrections).

Phase 2 application and event observations are summarized in [the runbook](aws-deployment.md#verified-deployment-19-december-2026). Private raw logs and real Console screenshots are not copied into this record. No credentials, endpoint, AWS identifiers, user IDs, challenge IDs or correlation IDs are included.
