import assert from 'node:assert/strict';
import test from 'node:test';
import { assertTestDbUrlAllowed, isLoopbackHost } from './e2e-db-guard.mjs';

test('loopback hosts always pass, no opt-in needed', () => {
  for (const h of ['127.0.0.1', 'localhost', '::1', '[::1]']) assert.equal(isLoopbackHost(h), true);
  for (const h of ['127.0.0.1', 'localhost', '[::1]'])
    assertTestDbUrlAllowed(`postgres://${h}:5432/postgres`, {});
});

test('a hosted URL without the opt-in is refused, even though it is the dev project', () => {
  assert.throws(
    () => assertTestDbUrlAllowed('postgres://dev-db.example.com/postgres', {}),
    /Refusing to run tests against hosted database host/,
  );
});

test('opt-in without the exact host scope check is refused', () => {
  assert.throws(
    () =>
      assertTestDbUrlAllowed('postgres://dev-db.example.com/postgres', {
        E2E_HOSTED_DB: '1',
      }),
    /E2E_HOSTED_DB_HOST/,
  );
});

test('a wrong host with the opt-in is refused (live project can never pass as dev)', () => {
  assert.throws(
    () =>
      assertTestDbUrlAllowed('postgres://live-db.example.com/postgres', {
        E2E_HOSTED_DB: '1',
        E2E_HOSTED_DB_HOST: 'dev-db.example.com',
      }),
    /Refusing/,
  );
});

test('hosted dev with opt-in and matching host passes and returns the parsed URL', () => {
  const url = assertTestDbUrlAllowed('postgres://dev-db.example.com/postgres', {
    E2E_HOSTED_DB: '1',
    E2E_HOSTED_DB_HOST: 'dev-db.example.com',
  });
  assert.equal(url.host, 'dev-db.example.com');
});
