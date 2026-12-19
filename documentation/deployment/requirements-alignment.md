# Alignment with the HabitLoop case-study brief

The supplied case study specifies six microservices, a SvelteKit frontend, S3 frontend hosting, a segmented VPC, a public-subnet ALB and private ECS workloads, ECR, RDS, DynamoDB, EventBridge, Lambda, secret/configuration management, IAM, network security and CloudWatch. It does not name CloudFront as a required AWS service.

## AWS delivery adjustment

| Brief requirement | API Gateway demonstration configuration |
| --- | --- |
| S3 frontend hosting and global low-latency distribution | The compiled immutable frontend JavaScript/CSS and other assets are stored in a private S3 bucket. A scoped asset-reading Lambda delivers them over the generated regional HTTPS API Gateway endpoint. Global edge caching remains unavailable because CloudFront access for this account was declined pending additional billing history. The latest CLI pass listed S3 assets but did not recheck HTTP cache headers. |
| Separate VPC public, application and data segments | Two availability zones; public ALB, private app subnets and isolated data subnets. |
| ALB in public subnets routing securely to private backends | The verified API Gateway VPC-link integration targets an internal ALB in public subnets. Its listener accepts traffic from the VPC-link security group; ECS targets have private IPs in private app subnets. A legacy internet-facing ALB remains provisioned with restricted ingress pending cleanup review. |
| ECS with Auto Scaling and private ECR | Seven Fargate services (six APIs plus SvelteKit), CPU/queue scaling, private immutable image registry. |
| RDS and DynamoDB | Private encrypted PostgreSQL with service schemas; DynamoDB projections and cohort contributions. |
| EventBridge and Lambda | Verified partner receipt, normalized events and asynchronous projections. |
| Secrets Manager, environment configuration and IAM | Per-service credential sets and an asset reader scoped to frontend keys. The CDK configuration gives token-signing material only to User; other services retrieve its public JWK. Live verification found wildcard resources in some IAM policy statements, so least privilege is not established for every role. |
| SGs, network ACLs, private subnets and HTTPS/TLS | Public HTTPS terminates at API Gateway; the VPC link and SGs isolate the ALB HTTP origin, which remains HTTP. PostgreSQL uses TLS; the data NACL restricts database traffic. |
| CloudWatch | The CloudWatch dashboard and AWS verification record document the demonstration. The CDK configuration includes active-ALB and HTTP API 5xx/p95 latency alarms and a stopped service-task alarm for selected failure stop codes. Existing auth/API rejection log filters remain distinct from these alarms. |

Amazon API Gateway is a managed regional HTTPS ingress. It connects to an Application Load Balancer using a VPC link. The public endpoint and Cognito callback use its generated execute-api hostname. The application services, domain contracts, data and event pipeline follow the original design.

The CloudFront delivery option is also retained in CDK for an account that supports it. AWS Support confirmed this account requires additional paid billing history before CloudFront access can be re-evaluated. The regional deployment addresses available service requirements while documenting the global edge-delivery limitation. Historical live API Gateway health, login, asset, and Phase 2 workflow results are recorded in [the deployment runbook](aws-deployment.md#verified-deployment-19-december-2026). Implementation improvements are described [here](aws-deployment.md#implementation-review-and-corrections).

Official AWS references:

- [HTTP API private integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-private.html)
- [Cognito client callback URL requirements](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-client-apps.html)
