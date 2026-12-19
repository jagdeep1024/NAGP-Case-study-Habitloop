# Walkthrough screenshots

These screenshots use synthetic local fixtures or the synthetic AWS demonstration account. They are visual aids for the user walkthrough, not production telemetry.

AWS stills document the walkthrough captured on 19 December 2026. See the [deployment correction notes](../deployment/aws-deployment.md#implementation-review-and-corrections) and [Console evidence index](../deployment/evidence/README.md).

## Local Compose

- [Registration](local/01-registration.png)
- [Pending](local/02-pending.png), [missed](local/03-missed.png) and [completed](local/04-completed.png) occurrence states
- [Challenge progress](local/05-challenges.png)
- [Timing recommendation](local/06-recommendation.png) and [schedule application](local/07-recommendation-applied.png)

## Regional AWS demonstration

- [Login](cloud/01-cloud-login.png), [hosted sign-in](cloud/02-cognito-signin.png) and [community selection](cloud/03-cloud-onboarding.png)
- [Pending](cloud/04-cloud-habit-pending.png), [challenge joined](cloud/05-cloud-challenge-joined.png), [missed](cloud/06-cloud-habit-missed.png) and [completed](cloud/07-cloud-habit-completed.png)
- [Wearable consent](cloud/08-cloud-wearable-consent.png), [connection](cloud/09-cloud-wearable-connected.png) and [wearable activity](cloud/10-cloud-wearable-activity.png)
- [Challenge cohort](cloud/11-cloud-cohort.png), [recommendation evidence](cloud/12-cloud-recommendation.png) and [applied schedule](cloud/13-cloud-recommendation-applied.png)

Cloud images contain synthetic account-level demonstration state. Console evidence is separately redacted in [deployment/evidence](../deployment/evidence/README.md). The final video editor should use reviewed clips/stills, avoid credential-entry frames, blur the synthetic provider-account identifier, and avoid presenting duplicate challenge rows as a single record.
