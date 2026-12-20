# Architecture diagrams

Each diagram is available as a high-resolution PNG for easy viewing and an SVG vector source for scaling. The AWS deployment diagram reflects the regional API Gateway topology verified for this account. Conceptual and failure/capacity diagrams explain design intent and are not additional live resources or load-test results.

| Diagram | Purpose | Status |
| --- | --- | --- |
| Service architecture · [PNG](01-service-architecture.png) · [SVG](01-service-architecture.svg) | Six services, client/server boundary and data stores. | Implemented architecture overview. |
| Member workflow · [PNG](02-member-workflow.png) · [SVG](02-member-workflow.svg) | Conceptual member-facing UI/workflow wireframe. | Design illustration, not a literal screenshot. |
| AWS deployment · [PNG](03-aws-deployment.png) · [SVG](03-aws-deployment.svg) | VPC, API Gateway VPC link, internal ALB, ECS and data/event services. | Regional AWS deployment topology verified on 19 December 2026, with monitoring and security configuration documented in the deployment guide. |
| AWS CloudFront design · [PNG](03-aws-cloudfront-design.png) · [SVG](03-aws-cloudfront-design.svg) | Optional CloudFront delivery and origin protection profile. | Global delivery profile for AWS accounts with CloudFront access. |
| Activity flow · [PNG](04-activity-flow.png) · [SVG](04-activity-flow.svg) | Habit, occurrence, challenge, wearable and recommendation event flow. | Application flow illustration. |
| Failure and recovery · [PNG](05-failure-and-recovery.png) · [SVG](05-failure-and-recovery.svg) | Outbox, retry, duplicate and failure destinations. | Architectural behavior diagram; use verification notes for observed AWS resources. |
| Sync burst backlog · [PNG](06-sync-burst-backlog.png) · [SVG](06-sync-burst-backlog.svg) | Modeled sync burst and backlog/capacity example. | Explanatory model, not an AWS load test or measured benchmark. |
