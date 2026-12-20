# AWS Console evidence

Original AWS Console screenshots captured during the HabitLoop AWS demonstration on 19 December 2026. The images retain the account, resource and configuration details displayed in the console.

The [AWS deployment guide](../aws-deployment.md) and [CLI verification record](../verification-2026-12-19.md) provide additional configuration and runtime observations.

| Screenshot | Evidence shown | Original capture |
| --- | --- | --- |
| [01-cloudformation-stacks.png](01-cloudformation-stacks.png) | CloudFormation stack list: Workloads, Migration, Foundation and Delivery show `UPDATE_COMPLETE`; CDKToolkit shows `CREATE_COMPLETE`. | `01_cloudformation-stacks_raw.png` |
| [03-api-vpc-links.png](03-api-vpc-links.png) | API Gateway VPC Link status `Available`, its application subnet names/AZs, and VPC-internal security-group section. | `03_api-vpc-links_raw.png` |
| [04-ecs-services.png](04-ecs-services.png) | ECS cluster active with 7 services, 7 running tasks, all 7 services active and 1/1 tasks running. | `04_ecs-services_raw.png` |
| [05-ecr-images.png](05-ecr-images.png) | Private ECR repository image list, including current tag `habitloop-demo-20261219-02` and prior tag `habitloop-demo-20261218-01`. | `05_ecr-images_raw.png` |
| [06-rds-instance.png](06-rds-instance.png) | RDS instance available, PostgreSQL, db.t4g.micro, and internet gateway disabled. | `06_rds-instance_raw.png` |
| [07-rds-encryption.jpg](07-rds-encryption.jpg) | RDS primary storage encryption enabled with the AWS-managed `aws/rds` key. | `05-rds-config.jpg` |
| [08-s3-private-access.png](08-s3-private-access.png) | Bucket Block Public Access is On; AWS reports public access blocked. | `07_s3-properties_raw.png` |
| [09-dynamodb-projection.png](09-dynamodb-projection.png) | DynamoDB table active, partition key `pk`, sort key `sk`, on-demand mode, 8 items. | `14_dynamodb-table_raw.png` |
| [10-eventbridge-bus-rules.png](10-eventbridge-bus-rules.png) | Custom event bus with three enabled rules. | `15_eventbridge-bus_raw.png` |
| [11-sqs-queue-dlq.png](11-sqs-queue-dlq.png) | Standard SQS queue with SSE-SQS encryption and a dead-letter queue enabled. | `16_sqs-queue_raw.png` |
| [12-cloudwatch-dashboard-list.png](12-cloudwatch-dashboard-list.png) | CloudWatch custom dashboard `HabitLoop-demo` exists. | `18_cloudwatch-dashboards_raw.png` |
| [13-vpc-inventory.png](13-vpc-inventory.png) | VPC inventory shows the HabitLoop VPC available. | `19_vpc-resource-map_raw.png` |
| [14-alb-target-groups.png](14-alb-target-groups.png) | Four target groups use HTTP/IP targets on ports 3000 and 8080. | `20_alb-target-groups_raw.png` |
| [15-lambda-normalizer.png](15-lambda-normalizer.png) | Normalizer Lambda diagram shows EventBridge and SQS connections. | `24_lambda-normalizer_raw.png` |
| [16-api-access-log-group.png](16-api-access-log-group.png) | API Gateway ingress access log group has 39 streams and one-week retention. | `25_access-logs_raw.png` |
| [17-secrets-manager-names.png](17-secrets-manager-names.png) | Secrets Manager list shows credential/key secret categories only. | `26_secrets-names_raw.png` |
| [18-api-routes.png](18-api-routes.png) | HTTP API route tree includes the default dynamic route, static asset routes and `/review`. | `27_api-detail_raw.png` |
| [19-api-integrations.png](19-api-integrations.png) | `$default` uses a VPC Load Balancer integration; static asset routes and `/review` use Lambda. | `29_api-integrations_raw.png` |
| [20-alb-schemes.png](20-alb-schemes.png) | Both ALBs are active; one is internet-facing and one is internal, each across two AZs. | `31_internal-alb-listeners_raw.png` |
| [21-cognito-pool-overview.png](21-cognito-pool-overview.png) | Cognito user pool overview with Essentials plan and two users. | `39_cognito-app-clients_raw.png` |
| [22-cloudwatch-dashboard-metrics.png](22-cloudwatch-dashboard-metrics.png) | CloudWatch dashboard metrics include origin request count/latency, queue depth and service CPU/memory. | `44_dashboard-detail_raw.png` |
| [23-vpc-resource-map.jpg](23-vpc-resource-map.jpg) | Partial VPC map shows public, application and data subnet nodes and route-table associations. | `03-vpc-resource-map.jpg` |

The VPC resource map shows the public, application and data subnet layout. The RDS configuration capture shows primary storage encryption enabled and the master password concealed by the AWS Console. The Secrets Manager capture shows secret names and retrieval timestamps.

See the [verification record](../verification-2026-12-19.md) for ALB listener and target health, routing and network ACL rules, ECS autoscaling, Cognito callback and other configuration details checked through the AWS CLI.
