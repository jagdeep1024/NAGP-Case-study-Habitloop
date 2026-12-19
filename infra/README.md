# Infrastructure workspace

This AWS CDK v2 workspace defines four stacks: Delivery (regional API Gateway or the optional CloudFront profile), Foundation (VPC, data, identity and shared services), Migration (schema/history tasks) and Workloads (six ECS APIs, SvelteKit, scaling, queues, Lambda and CloudWatch).

The application loads deployment configuration from environment variables. The operator-only `.aws.env` is ignored by Git; start from the tracked `.aws.env.example` and never commit secrets or account/resource identifiers. The AWS profile must target the intended account and the selected stage. The deployed account uses `AWS_DELIVERY_MODE=apigateway`; CloudFront remains an optional design because access was denied pending additional billing history. The CDK configuration includes API Gateway and active-origin 5xx/p95 alarms plus an alarm for selected stopped ECS service tasks; the internal ALB stays in public subnets. Alarm state is recorded in CloudWatch.

## Workspace commands

From the repository root:

```sh
npm run build -w @habitloop/infra
npm run aws:check
npm run aws:bootstrap
npm run aws:deploy
```

`npm run aws:check` synthesizes deployment profiles; it does not provision AWS resources. Deployment and cleanup steps are in [the AWS runbook](../documentation/deployment/aws-deployment.md). See the [verified deployment diagram](../documentation/architecture/03-aws-deployment.svg), [requirements alignment](../documentation/deployment/requirements-alignment.md) and [CLI verification record](../documentation/deployment/verification-2026-12-19.md).
