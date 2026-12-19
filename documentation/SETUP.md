# Local setup

## Prerequisites

- Docker Engine or Docker Desktop with Docker Compose v2. Ensure `docker info` reports a server.
- Git and a browser. Node.js 24 is required only for tests and development.
- A free localhost port (3000 by default) and space for the application, PostgreSQL and DynamoDB Local images.

Clone the repository and open the project directory.

```sh
git clone https://github.com/jagdeep1024/NAGP-Case-study-Habitloop.git
cd NAGP-Case-study-Habitloop
docker compose up --build --wait
docker compose ps -a
```

Open [HabitLoop](http://localhost:3000). Setup should exit with code 0 and all seven continuously running application containers should be healthy. The two database containers store data in named volumes.

| Account | Email | Password |
| --- | --- | --- |
| Mira (Northside organizer) | mira@habitloop.test | habitloop-demo |
| Zoe (Riverside member) | zoe@habitloop.test | habitloop-demo |

The credentials above belong to synthetic local fixtures. Register a new account to test onboarding with a separate community.

Follow the [user walkthrough](USER-WALKTHROUGH.md) to exercise the application and simulator. Consult the [API reference](api/README.md) for service-level requests.

## Verify and troubleshoot

```sh
docker compose logs setup
docker compose logs -f activity analytics integration
curl -f http://localhost:3000/health
docker compose down
docker compose up --wait
```

The final commands restart the application with the same named volumes. To avoid changing an existing environment during testing, use a separate project and port.

```sh
export COMPOSE_PROJECT_NAME=habitloop-review
export WEB_PORT=3100
docker compose up --build --wait
```

For code checks and automated tests, install Node 24 and run:

```sh
npm ci
npm run check
npm test
npx playwright install chromium
APP_URL=http://localhost:3100 npm run test:browser
npm run test:compose
npm run aws:check
```

The browser suite needs freshly seeded fixtures and exercises the simulator inside Compose. The Compose recovery test uses the isolated project, stops and restarts Analytics, then recreates the stack to verify persisted records. On a platform where the engine socket is unavailable, start the Docker engine and retry. If port 3000 is unavailable, use `WEB_PORT` consistently for Compose and your browser. If setup exits unsuccessfully, inspect its logs before starting services.

To remove only the isolated review stack and its synthetic database volumes after testing, run `docker compose -p habitloop-review down -v`. Omit `-v` to retain its data.
