# Service API contracts

Each service has an OpenAPI 3.1 document. Open these files in a Swagger-compatible editor, or import the individual documents into Postman.

The User contract documents the routes for organizer community invites and internal Ed25519 public-key retrieval, plus onboarding invite-code input. The public verification key is available through the private service API.

| Service | Specification |
| --- | --- |
| User | [user.json](user.json) |
| Activity | [activity.json](activity.json) |
| Challenge | [challenge.json](challenge.json) |
| Integration | [integration.json](integration.json) |
| Analytics | [analytics.json](analytics.json) |
| Recommendation | [recommendation.json](recommendation.json) |

All six APIs are private inside the Compose network. SvelteKit calls them on behalf of the browser. Each authenticated request carries a short-lived signed tenant/member JWT. User registration, login, session handling and service-to-service endpoints use the private channel header. The simulated provider webhook authenticates the exact body with HMAC-SHA256 and a fresh Unix timestamp.

## Execute requests inside Compose

The following runs the example from the web container using the synthetic local credentials and local private channel header. Copy the access token only into local test requests.

```sh
docker compose exec -T web node --input-type=module - <<'JS'
const headers = {
  'content-type': 'application/json',
  'x-habitloop-internal': 'habitloop-local-private-channel-v1'
};
const post = async (path, body) => {
  const r = await fetch('http://user:8080' + path, {
    method: 'POST', headers, body: JSON.stringify(body)
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
};
const { session } = await post('/login', {
  email: 'mira@habitloop.test', password: 'habitloop-demo'
});
const { access } = await post('/session', { session });
const authorization = { authorization: 'Bearer ' + access };
for (const [service, path] of [
  ['activity', '/habits'], ['challenge', '/challenges'],
  ['analytics', '/summary'], ['recommendation', '/recommendations'],
  ['integration', '/partner-connections']
]) {
  const r = await fetch('http://' + service + ':8080' + path, {
    headers: authorization
  });
  console.log(service, r.status, await r.json());
}
JS
```

The wearable simulator signs requests directly. See the [user walkthrough](../USER-WALKTHROUGH.md) for example commands and expected results.

Validate the schemas using an OpenAPI 3.1 compatible validator:

```sh
uvx --from openapi-spec-validator openapi-spec-validator documentation/api/*.json
```
