import test from 'node:test';
import assert from 'node:assert/strict';
import { importJWK, jwtVerify } from 'jose';

test('user signer issues EdDSA tokens verifiable with the public JWK; other services cannot sign', async () => {
  process.env.SERVICE = 'user';
  process.env.TOKEN_KEY = 'test-only-user-signer-secret';
  const core = await import('../backend/dist/core.js?token-test');
  const context = {
    member: 'member-1', tenant: 'tenant-1', role: 'member', sessionKey: 'a'.repeat(64),
  };
  const signed = await core.token(context);
  const publicKey = await importJWK({ ...core.tokenPublicJwk(), alg: 'EdDSA' }, 'EdDSA');
  const verified = await jwtVerify(signed, publicKey, {
    issuer: 'habitloop-user', audience: 'habitloop-service', algorithms: ['EdDSA'],
  });
  assert.equal(verified.payload.member, context.member);
  assert.equal(verified.protectedHeader.alg, 'EdDSA');

  process.env.SERVICE = 'activity';
  await assert.rejects(core.token(context), /Only the user service can access TOKEN_KEY/);
});
