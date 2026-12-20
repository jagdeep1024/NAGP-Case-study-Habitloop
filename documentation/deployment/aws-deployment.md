# AWS deployment

The CDK application defines the demonstration configuration. The [network diagram](../architecture/03-aws-deployment.svg) reflects the live topology verified on 19 December 2026; the [CloudFront diagram](../architecture/03-aws-cloudfront-design.svg) remains an optional design, not the deployed path.

## Verified deployment (19 December 2026)

The [AWS Console evidence index](evidence/README.md) links the reviewed screenshots. The [deployment verification record](verification-2026-12-19.md) records additional observed CLI checks and identifies any evidence gaps. The observations are dated 19 December 2026.

The regional API Gateway HTTP API is the public HTTPS entry point. Its VPC link is `AVAILABLE` and connects to an **internal** ALB provisioned in the VPC's public subnets; the ALB accepts HTTP from the VPC-link security group. Its web target is healthy, and ECS task targets use private IPs in private application subnets. The earlier internet-facing ALB still exists for the original listener/routes; its security group is restricted. It is retained pending evidence review and a separate cleanup decision.

The four application stacks (Delivery, Foundation, Migration and Workloads) reported `UPDATE_COMPLETE` during verification. The deployed health endpoint returned HTTP 200 with `{"service":"web","status":"ready"}`. `/review`, `/login`, and the login page's CSS returned HTTP 200. `/auth/start` returned a Cognito redirect and a Secure, HttpOnly, SameSite=Lax OAuth cookie. An unsigned simulated wearable request returned HTTP 401. These checks establish ingress and the listed routes only; see the Phase 2 walkthrough below for authenticated behavior.

Phase 2 used the existing synthetic Cognito identity and `NY-runners` community. The imported synthetic history covered nine completions across sixteen prior scheduled days. The observed recommendation was 07:15 (morning 6/8; evening 3/8); applying it created schedule version 3, effective 20 December 2026 in `America/New_York`. A signed wearable delivery returned HTTP 202 and its retry HTTP 200 with `duplicate: true`; the correlated event chain was `PartnerActivityReceived.v1` → `PartnerActivityNormalized.v1` → `ActivityRecorded.v1`. One joined challenge card showed one participant, one completion participant and one credited day. These are observed demo results, not production traffic measurements. Repeated walkthrough recovery created seven same-name synthetic challenge rows (six joined); this fixture caveat is documented in the private evidence manifest.

The migration task revision used the later immutable application image that included the history-fixture parser adjustment. The original Workloads deployment and S3 static assets were built from the prior image release. This distinction matters when comparing ECR tags, ECS task revisions and the frontend currently served. Do not infer that the migration image replaced all running services or static assets.

The API Gateway delivery profile serves private S3 assets through a scoped Lambda. The endpoint is regional, so it does not provide CloudFront's global edge cache or its worldwide point-of-presence delivery. The CloudFront profile remains an optional design; this account's access request was declined pending additional billing history. The generated regional endpoint and the Cognito callback use the API Gateway hostname. The latest verification listed private S3 objects but did not recheck an asset HTTP response or cache headers.

## Implementation review and corrections

The application and infrastructure definitions incorporate the following review improvements. Local verification passed all six unit tests, all five browser tests and synthesis of both AWS delivery profiles. The dated AWS verification record describes the demonstrated environment.

- **Community joining:** an authenticated organizer can issue a random, one-time invite code. Only its SHA-256 hash is stored; the code expires after seven days. Onboarding consumes it transactionally while creating member membership and switching the session tenant. The complete invitation journey passed the local browser test.
- **Origin placement and alarms:** the internal ALB remains in public subnets per the assignment topology, with ECS targets in private application subnets. The CDK configuration includes target 5xx/p95 latency alarms on the active ALB and API Gateway, plus an alarm for stopped ECS service tasks with stop codes `EssentialContainerExited` or `TaskFailedToStart`; one-off migration/setup tasks are excluded. No alarm notification action is configured, so alarm state is visible in CloudWatch but does not page an operator.
- **Security and transport:** the ALB-to-API-Gateway integration remains HTTP over private routing; the current IaC does not add an ALB TLS listener. RDS connections use TLS. The service configuration gives the Ed25519 token signing private key only to User; other services fetch its public JWK from User's private `/internal/token-key` endpoint using the existing private channel header. The shared `INTERNAL_KEY` remains. The 19 December verification found wildcard resources in some IAM policies and did not verify DynamoDB encryption. These are security limitations, not evidence of fully least-privilege access or end-to-end TLS.
- **Delivery:** CloudFront/global edge distribution remains blocked for this account pending additional paid billing history. The regional private-S3 asset path remains the documented deployment profile; global edge delivery is not available or verified.

## Prerequisites and preflight

Install Node.js 24, Docker with Buildx, AWS CLI v2 and an AWS profile authorized for deployment. Set `AWS_PROFILE` in your shell for the sanitized verification examples. Use region `ap-south-1`. Confirm the account identity, applicable credit balance, account restrictions, regional capacity and costs before provisioning. Choose `AWS_DELIVERY_MODE=apigateway` for the regional HTTPS demo, or `cloudfront` for the optional global edge design. CloudFront requires an AWS account with distribution access. See [requirements alignment](requirements-alignment.md).

```sh
npm ci
npm run check
npm test
npm run aws:check
aws sts get-caller-identity --profile YOUR_PROFILE
```

Copy `.aws.env.example` to `.aws.env` and set the account, profile, region, stage, distinct availability zones, unique immutable release tag and the delivery mode. The CloudFront profile also requires its origin-facing managed prefix list. Stage `demo` uses one NAT gateway, a single-AZ encrypted RDS instance and one initial task per service. Set the simulated provider flag only for the authorized demo.

## Deploy

```sh
npm run aws:bootstrap
bash scripts/aws.sh delivery
npm run aws:deploy
```

The first command bootstraps CDK. Delivery deploys private S3 and the selected managed HTTPS endpoint. In API Gateway mode, the static asset routes and `/review` use a scoped Lambda to read private S3 objects. In CloudFront mode, the distribution initially displays a maintenance page. The deployment script reads the generated HTTPS domain, deploys Foundation, publishes the ARM64 image to private ECR, uploads the matching immutable frontend assets, starts the database migration task and verifies its exit code, runs the workloads stack, and then connects the dynamic application origin.

No domain purchase or certificate provisioning is required. With API Gateway, the generated regional HTTPS endpoint and VPC link reach the ALB in public subnets. The origin SG accepts the VPC link on port 80. Browser-cache headers apply to immutable assets served from private S3. With CloudFront, the distribution provides viewer HTTPS. Its public ALB HTTP origin restricts ingress to the origin-facing managed prefix list and requires a protected header stored in Secrets Manager. S3 uses Origin Access Control. Authenticated routes and callbacks disable caching. Private ECS workloads and the normalization Lambda run in application subnets and reach encrypted PostgreSQL in isolated data subnets through TLS. The data network ACL restricts application database traffic and return paths.

## Verify and demonstrate

- Check the Delivery stack application URL, API Gateway routes and private S3 permissions or the CloudFront origin behaviors and access control, according to the configured delivery mode.
- Check Foundation's VPC, two AZ subnet tiers, NAT routes, data NACL, security groups, ALB listener and target groups, encrypted RDS, ECR, DynamoDB, SQS and EventBridge.
- Check Workloads' seven healthy ECS services, Auto Scaling, normalization Lambda, CloudWatch dashboard and alarms. Check task health, queue depth and actual event correlation IDs in the logs.
- Use the existing synthetic Cognito identity and complete the [user walkthrough](../USER-WALKTHROUGH.md) on the deployed URL.

For the cloud timing recommendation demonstration, register a new Cognito user, create a new community as organizer and create a fresh habit with all seven days and an evening time of 18:30. Resolve the user's actual Cognito subject and selected tenant/habit UUIDs as an authorized operator. Run the guarded one-shot ECS task with the following environment values:

```sh
export DEMO_COGNITO_SUBJECT=REGISTERED_COGNITO_SUBJECT
export DEMO_TENANT=ACTUAL_TENANT_UUID
export DEMO_HABIT=FRESH_HABIT_UUID
bash scripts/aws.sh history
```

The task imports nine synthetic completions over sixteen previous scheduled days. It is available only in stage `demo`, verifies the member and community ownership, refuses an existing activity history, and records an idempotent import marker. Identify this synthetic history during the walkthrough.

For a simulated wearable event, retrieve the authorized webhook key from Secrets Manager into the operator's process environment without printing it. Set `INTEGRATION_URL` to the generated HTTPS origin and use the same built simulator `node backend/dist/demo.js partner --account ACCOUNT --scenario duplicate`. The two deliveries should produce one canonical wearable log.

## Release rollback and cleanup

For a release rollback, set the original compatible immutable image tag and repeat the deployment. Old immutable assets remain available. Migrations run under an advisory lock.

After the app recording, screenshots and evidence are independently verified, publish the static reviewer page with `bash scripts/aws.sh review` and verify it loads at `/review` for API Gateway or the distribution root for CloudFront. Update the reviewer page with actual results before publication. Check the account's zero-cost hosting eligibility. Use `bash scripts/aws.sh destroy` to remove the dedicated demo stacks; set `KEEP_REVIEW_DELIVERY=true` only when the independent static hosting cost has been verified as zero. Inspect CloudFormation, remaining RDS snapshots, ECR images, CloudWatch log groups, S3 buckets, secrets, Elastic IPs, NAT gateways and other resources after teardown. CDK bootstrap resources are a separate stack.

## Sanitized verification commands

Run from an authorized operator environment. These commands intentionally print stack status and health response without exposing account or resource identifiers:

```sh
aws cloudformation describe-stacks --profile "$AWS_PROFILE" --region ap-south-1 \
  --query 'Stacks[].[StackName,StackStatus]' --output table
aws apigatewayv2 get-vpc-links --profile "$AWS_PROFILE" --region ap-south-1 \
  --query 'Items[].[Status]' --output table
curl -fsS --max-time 35 https://<regional-api-host>/health
```

The evidence index contains the original AWS Console screenshots. Raw recordings and user-specific material stay outside the repository; see the [review gallery](../review/README.md) for the included walkthrough stills.
