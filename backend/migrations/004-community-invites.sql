CREATE TABLE identity.community_invites (
  id text PRIMARY KEY,
  tenant text NOT NULL REFERENCES identity.tenants,
  token_hash text UNIQUE NOT NULL,
  created_by text NOT NULL REFERENCES identity.people,
  expires_at timestamptz NOT NULL,
  accepted_by text REFERENCES identity.people,
  accepted_at timestamptz
);
CREATE INDEX community_invites_tenant ON identity.community_invites (tenant, expires_at);
