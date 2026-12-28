import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSaasSignature, verifySaasSignature } from '../server/saasIntegration.ts';

test('MeuNegócio Digital service signature accepts the exact signed request', () => {
  const secret = 'test-secret-with-at-least-32-characters-long';
  const timestamp = '1798477200';
  const nonce = 'nonce_0123456789abcdef';
  const rawBody = '{"tenant_ref":"tenant-1"}';
  const signature = buildSaasSignature(secret, timestamp, nonce, rawBody);
  assert.equal(verifySaasSignature({ secret, timestamp, nonce, signature, rawBody, nowMs: Number(timestamp) * 1000 }), true);
});

test('service signature rejects a modified body', () => {
  const secret = 'test-secret-with-at-least-32-characters-long';
  const timestamp = '1798477200';
  const nonce = 'nonce_0123456789abcdef';
  const signature = buildSaasSignature(secret, timestamp, nonce, '{"a":1}');
  assert.equal(verifySaasSignature({ secret, timestamp, nonce, signature, rawBody: '{"a":2}', nowMs: Number(timestamp) * 1000 }), false);
});

test('service signature rejects expired timestamps and malformed nonces', () => {
  const secret = 'test-secret-with-at-least-32-characters-long';
  const timestamp = '1798477200';
  const nonce = 'short';
  const rawBody = '';
  const signature = buildSaasSignature(secret, timestamp, nonce, rawBody);
  assert.equal(verifySaasSignature({ secret, timestamp, nonce, signature, rawBody, nowMs: Number(timestamp) * 1000 }), false);
  assert.equal(verifySaasSignature({ secret, timestamp: '1', nonce: 'nonce_0123456789abcdef', signature, rawBody, nowMs: Number(timestamp) * 1000 }), false);
});
