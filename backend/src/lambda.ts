import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { normalize } from './integration.js';
import { eventSchema } from './events.js';
import { setting } from './core.js';

const secrets = new SecretsManagerClient({});
export async function handler(envelope: { detail: unknown }) {
  if (!process.env.PGPASSWORD) {
    const value = await secrets.send(new GetSecretValueCommand({ SecretId: setting('PG_SECRET_ARN') }));
    if (!value.SecretString) throw new Error('Integration database secret has no password.');
    process.env.PGPASSWORD = value.SecretString;
  }
  await normalize(eventSchema.parse(envelope.detail));
}
