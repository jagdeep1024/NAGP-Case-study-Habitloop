# Architecture diagrams

These diagrams serve different purposes. The AWS deployment diagram reflects the regional API Gateway topology verified for this account. Conceptual and failure/capacity diagrams explain design intent and are not additional live resources or load-test results.

| Diagram | Purpose | Status |
| --- | --- | --- |
| [01-service-architecture.svg](01-service-architecture.svg) | Six services, client/server boundary and data stores. | Implemented architecture overview. |
| [02-member-workflow.svg](02-member-workflow.svg) | Conceptual member-facing UI/workflow wireframe. | Design illustration, not a literal screenshot. |
| [03-aws-deployment.svg](03-aws-deployment.svg) | VPC, API Gateway VPC link, internal ALB, ECS and data/event services. | Actual regional AWS deployment topology, verified 19 December 2026. The retained internet-facing ALB is described in the deployment guide. |
| [03-aws-cloudfront-design.svg](03-aws-cloudfront-design.svg) | Optional CloudFront delivery and origin protection profile. | Alternate design, not deployed in this account. |
| [04-activity-flow.svg](04-activity-flow.svg) | Habit, occurrence, challenge, wearable and recommendation event flow. | Application flow illustration. |
| [05-failure-and-recovery.svg](05-failure-and-recovery.svg) | Outbox, retry, duplicate and failure destinations. | Architectural behavior diagram; use verification notes for observed AWS resources. |
| [06-sync-burst-backlog.svg](06-sync-burst-backlog.svg) | Modeled sync burst and backlog/capacity example. | Explanatory model, not an AWS load test or measured benchmark. |
