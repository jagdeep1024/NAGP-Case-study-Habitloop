# HabitLoop user walkthrough

Start the stack using [SETUP.md](SETUP.md). The following scenario uses local synthetic fixtures. In AWS, sign in through Cognito and use the guarded synthetic history import described in the [deployment guide](deployment/aws-deployment.md).

## 1. Registration and onboarding

1. Open the login screen. Select **Create an account**, enter a name, a new email and a password at least eight characters long.
2. Create a community, choose an IANA time zone such as `Asia/Kolkata`, and select **Continue**.
3. The dashboard opens for the new community. Create a habit called Evening walk with a 30-minute goal, a preferred time and all seven days scheduled.
4. Confirm the scheduled day is Pending. Select **Mark as missed** and check that it changes to Missed. Enter 30 minutes and select **Mark done**. A qualifying activity takes precedence and the day becomes Completed. Recent activity shows the saved log.

To exercise the community join flow, sign in as the organizer of an existing community and open **Challenges**. Generate a community invite code, then share it with a newly registered account. On onboarding, choose the separate join-with-invitation form and enter the code; the new member joins the organizer's community and lands on Dashboard. Codes are single use and expire after seven days. The flow passed the local browser test.

## 2. Challenges and cohort insights

1. Sign out and use the local Mira account from SETUP.md. Open **Challenges**.
2. Accept the Northside 30-Day Walk invitation. The card displays Joined and aggregate participant and completion counts.
3. Open Dashboard and log at least 30 minutes against a habit. Refresh progress after the event has processed. Challenge progress reflects one qualifying credited day.
4. Log a second activity on the same local challenge day. The challenge still credits a single day.
5. Sign in as Zoe in a separate browser session. Her Riverside community has its own challenge and cannot access Northside's private data.

## 3. Simulated wearable integration

1. While signed in as Mira, open Integrations, choose a habit and approve the simulated wearable.
2. Copy the account identifier displayed on the page. Send a signed simulated event from the case-study directory:

```sh
docker compose run --rm demo partner --account ACCOUNT_FROM_INTEGRATIONS --scenario duplicate
```

The first delivery returns HTTP 202; the repeated delivery returns HTTP 200 with duplicate true. Refresh Dashboard to see a wearable log. Manual and wearable logs on the same qualifying day earn one challenge credit.

The `correction`, `delete` and `invalid-signature` scenarios exercise revisions, deletion and rejection respectively. Corrections or deletion can reverse a completion when no qualifying log remains.

## 4. Analytics and recommendation

1. Mira's Daily walk contains synthetic history with six of eight morning and three of eight evening opportunities completed. Dashboard displays recent scheduled states, streak and projection freshness.
2. Open **Recommendations**. The timing recommendation proposes 07:15 based on the higher completion rate.
3. Select **Apply suggestion**. A new schedule version takes effect the next habit-local day. Previous schedule history and completions remain available.
4. A newly registered member needs enough opportunities and completion history to see a recommendation. The empty state provides guidance.

See the [documentation guide](README.md), [frontend/backend design](application/frontend.md) and [API contracts](api/README.md) for the request and asynchronous update paths.

## Local walkthrough screenshots

These screens were captured from the local Compose demo with synthetic accounts.

- [Registration screen](review/local/01-registration.png)
- [Pending occurrence](review/local/02-pending.png), [missed occurrence](review/local/03-missed.png), [completed occurrence](review/local/04-completed.png)
- [Challenge and aggregate insights](review/local/05-challenges.png)
- [Personalized timing suggestion](review/local/06-recommendation.png), [schedule change confirmation](review/local/07-recommendation-applied.png)
- [Cloud walkthrough screenshots](review/README.md) — sign-in, onboarding, activity, challenge, integration and recommendation evidence.
