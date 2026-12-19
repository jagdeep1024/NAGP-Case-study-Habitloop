# Documentation guide

HabitLoop documentation is organized around setup, operation, the case-study requirements, and implementation details.

## Start here

- [Local setup](SETUP.md) — prerequisites, Docker Compose start-up, local synthetic accounts and troubleshooting.
- [User walkthrough](USER-WALKTHROUGH.md) — registration, habits, challenges, wearable simulation and recommendations.
- [Service API contracts](api/README.md) — six OpenAPI 3.1 specifications and local request examples.
- [Requirement mapping](requirements.md) — Session 1/2/3 bullets and the end-to-end case-study flow mapped to implementation and evidence.

## Design

- [Frontend design](application/frontend.md) — SvelteKit routes, server actions, Lit elements, session handling and state updates.
- [Backend design](application/backend.md) — six service boundaries, tenant isolation, PostgreSQL ownership and event flow.
- [Architecture diagram index](architecture/README.md) — all seven diagrams and their verified/conceptual status.

## Deployment and evidence

- [AWS deployment guide](deployment/aws-deployment.md) — prerequisites, deployment, verification, rollback and cleanup.
- [Requirements alignment](deployment/requirements-alignment.md) — regional delivery adjustment and global caching limitation.
- [AWS verification record](deployment/verification-2026-12-19.md) — sanitized CLI observations and their limits.
- [Implementation review and corrections](deployment/aws-deployment.md#implementation-review-and-corrections) — community invitations, token signing, monitoring and delivery configuration.
- [Shareable Console evidence](deployment/evidence/README.md) — reviewed screenshots and screenshot-specific gaps.
- [Review page](review/index.html) — static reviewer landing page.

## Demonstration deliverables

- [Demonstration video](../HabitLoop-Demonstration.mp4)
- [Video transcript](../HabitLoop-Video-Transcript.txt)
- [Case-study report](case-study.md) · [PDF export](../HabitLoop-Case-Study.pdf)
