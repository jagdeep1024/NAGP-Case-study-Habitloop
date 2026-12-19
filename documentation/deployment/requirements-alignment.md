# Alignment with the HabitLoop case-study brief

The supplied case study specifies six microservices, a SvelteKit frontend, S3 frontend hosting, a segmented VPC, a public-subnet ALB and private ECS workloads, ECR, RDS, DynamoDB, EventBridge, Lambda, secret/configuration management, IAM, network security and CloudWatch. It does not name CloudFront as a required AWS service.

## AWS delivery adjustment

| Brief requirement | API Gateway demonstration configuration |
| --- | --- |
| S3 frontend hosting and global low-latency distribution | The compiled immutable frontend JavaScript/CSS and other assets are stored in a private S3 bucket. A scoped asset-reading Lambda delivers them over the generated HTTPS API Gateway endpoint with browser cache headers. The endpoint is regional; global edge caching remains a limitation of this deployment. |
| Separate VPC public, application and data segments | Two availability zones; public ALB, private app subnets and isolated data subnets. |
| ALB in public subnets routing securely to private backends | The verified API Gateway VPC-link integration targets an internal ALB in public subnets. Its listener accepts traffic from the VPC-link security group; ECS targets have private IPs in private app subnets. A legacy internet-facing ALB remains provisioned with restricted ingress pending cleanup review. |
| ECS with Auto Scaling and private ECR | Seven Fargate services (six APIs plus SvelteKit), CPU/queue scaling, private immutable image registry. |
| RDS and DynamoDB | Private encrypted PostgreSQL with service schemas; DynamoDB projections and cohort contributions. |
| EventBridge and Lambda | Verified partner receipt, normalized events and asynchronous projections. |
| Secrets Manager, environment configuration and IAM | Per-service credentials and narrowly scoped task/Lambda permissions; asset reader can access only frontend keys. |
| SGs, network ACLs, private subnets and HTTPS/TLS | Public HTTPS terminates at API Gateway; the VPC link and SGs isolate the ALB HTTP origin. PostgreSQL uses TLS; the data NACL restricts database traffic. |
| CloudWatch | Application and task-state logs; dashboard, latency, API/authentication and queue alarms. |

Amazon API Gateway is a managed regional HTTPS ingress. It connects to an Application Load Balancer using a VPC link. The public endpoint and Cognito callback use its generated execute-api hostname. The application services, domain contracts, data and event pipeline follow the original design.

The CloudFront delivery option is also retained in CDK for an account that supports it. AWS Support confirmed this account requires additional paid billing history before CloudFront access can be re-evaluated. The regional deployment addresses the available service requirements while documenting the global edge-delivery limitation. Live API Gateway health, login, asset, and Phase 2 workflow results are recorded in [the deployment runbook](aws-deployment.md#verified-deployment-19-december-2026).

Official AWS references:

- [HTTP API private integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-private.html)
- [Cognito client callback URL requirements](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-client-apps.html)
