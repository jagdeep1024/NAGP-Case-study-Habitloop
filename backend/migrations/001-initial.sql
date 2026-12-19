CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS activity;
CREATE SCHEMA IF NOT EXISTS challenge;
CREATE SCHEMA IF NOT EXISTS integration;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS recommendation;

CREATE TABLE identity.people (
  id text PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL, password_hash text,
  oidc_subject text UNIQUE, zone text NOT NULL DEFAULT 'America/New_York'
);
CREATE TABLE identity.tenants (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE identity.memberships (
  tenant text REFERENCES identity.tenants, member text REFERENCES identity.people, role text NOT NULL,
  PRIMARY KEY (tenant, member), CHECK (role IN ('member','organizer'))
);
CREATE TABLE identity.sessions (
  token_hash text PRIMARY KEY, member text NOT NULL REFERENCES identity.people,
  tenant text REFERENCES identity.tenants, expires_at timestamptz NOT NULL
);

CREATE TABLE activity.habits (
  tenant text NOT NULL, member text NOT NULL, id text NOT NULL, name text NOT NULL, zone text NOT NULL,
  minutes int NOT NULL CHECK (minutes BETWEEN 1 AND 1440), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, member, id)
);
CREATE TABLE activity.schedules (
  tenant text NOT NULL, member text NOT NULL, habit text NOT NULL, version int NOT NULL,
  effective_date date NOT NULL, days int[] NOT NULL, preferred_time text NOT NULL,
  PRIMARY KEY (tenant, member, habit, version),
  FOREIGN KEY (tenant, member, habit) REFERENCES activity.habits
);
CREATE TABLE activity.logs (
  tenant text NOT NULL, member text NOT NULL, habit text NOT NULL, id text NOT NULL,
  source text NOT NULL CHECK (source IN ('manual','wearable')), minutes int NOT NULL,
  occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL,
  habit_date date NOT NULL, schedule_version int NOT NULL, revision int NOT NULL,
  duplicate_key text NOT NULL, request_hash text, deleted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant, member, id), UNIQUE (tenant, member, source, duplicate_key),
  FOREIGN KEY (tenant, member, habit, schedule_version) REFERENCES activity.schedules
);
CREATE INDEX activity_logs_recent ON activity.logs (tenant, member, occurred_at DESC);

CREATE TABLE challenge.challenges (
  tenant text NOT NULL, id text NOT NULL, name text NOT NULL, visibility text NOT NULL,
  zone text NOT NULL, starts date NOT NULL, ends date NOT NULL, minutes int NOT NULL,
  PRIMARY KEY (tenant, id), CHECK (visibility IN ('public','private')), CHECK (starts <= ends)
);
CREATE TABLE challenge.participation (
  tenant text NOT NULL, challenge text NOT NULL, member text NOT NULL, joined_at timestamptz NOT NULL,
  PRIMARY KEY (tenant, challenge, member), FOREIGN KEY (tenant, challenge) REFERENCES challenge.challenges
);
CREATE TABLE challenge.invites (
  tenant text NOT NULL, id text NOT NULL, challenge text NOT NULL, member text NOT NULL,
  expires_at timestamptz NOT NULL, accepted_at timestamptz,
  PRIMARY KEY (tenant, id), FOREIGN KEY (tenant, challenge) REFERENCES challenge.challenges
);

CREATE TABLE integration.links (
  state_hash text PRIMARY KEY, tenant text NOT NULL, member text NOT NULL, habit text NOT NULL,
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE integration.connections (
  tenant text NOT NULL, member text NOT NULL, habit text NOT NULL, id text NOT NULL,
  provider_account text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT true, last_sync timestamptz,
  PRIMARY KEY (tenant, member, id)
);
CREATE UNIQUE INDEX integration_active_connection ON integration.connections (tenant, member) WHERE active;
CREATE TABLE integration.receipts (
  tenant text NOT NULL, member text NOT NULL, connection text NOT NULL, id text NOT NULL, payload jsonb NOT NULL,
  payload_hash text NOT NULL, received_at timestamptz NOT NULL, processed_at timestamptz,
  PRIMARY KEY (tenant, member, connection, id),
  FOREIGN KEY (tenant, member, connection) REFERENCES integration.connections
);

CREATE TABLE recommendation.suggestions (
  tenant text NOT NULL, member text NOT NULL, id text NOT NULL, habit text NOT NULL, version int NOT NULL,
  kind text NOT NULL, proposal jsonb NOT NULL, evidence jsonb NOT NULL, status text NOT NULL,
  PRIMARY KEY (tenant, member, id)
);

CREATE TABLE activity.outbox (
  id text PRIMARY KEY, event jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE TABLE challenge.outbox (LIKE activity.outbox INCLUDING ALL);
CREATE TABLE integration.outbox (LIKE activity.outbox INCLUDING ALL);
ALTER TABLE activity.schedules ADD COLUMN change_id text;
CREATE UNIQUE INDEX activity_schedule_change ON activity.schedules (tenant,member,habit,change_id) WHERE change_id IS NOT NULL;
