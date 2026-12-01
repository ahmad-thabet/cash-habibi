import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diff } from './openapi-diff.mjs';

const doc = (paths) => ({ paths });
const ok = (props, required = []) => ({
  responses: {
    200: {
      content: { 'application/json': { schema: { type: 'object', properties: props, required } } },
    },
  },
});
const body = (props, required = []) => ({
  requestBody: {
    content: { 'application/json': { schema: { type: 'object', properties: props, required } } },
  },
});

test('same document has no breaking changes; additions are fine', () => {
  const a = doc({ '/x': { get: ok({ id: { type: 'string' } }) } });
  const b = doc({
    '/x': { get: ok({ id: { type: 'string' }, extra: { type: 'number' } }) },
    '/y': { get: ok({}) },
  });
  assert.deepEqual(diff(a, a), []);
  assert.deepEqual(diff(a, b), []);
});

test('removed endpoint, removed field, changed type and new required field are breaking', () => {
  const a = doc({
    '/x': {
      get: ok({ id: { type: 'string' }, n: { type: 'number' } }),
      post: body({ a: { type: 'string' } }),
    },
    '/gone': { get: ok({}) },
  });
  const b = doc({
    '/x': {
      get: ok({ n: { type: 'string' } }),
      post: body({ a: { type: 'string' }, b: { type: 'string' } }, ['b']),
    },
  });
  const found = diff(a, b).join('\n');
  assert.match(found, /GET \/gone: endpoint was removed/);
  assert.match(found, /field "id" was removed/);
  assert.match(found, /type changed from number to string/);
  assert.match(found, /field "b" is now required/);
});

import { nextVersion } from './release-lint.mjs';

test('release version rules match release-on-main.yml', () => {
  assert.equal(nextVersion('v1.8.0', ['test: x', 'ci: y']).version, 'v1.8.1');
  assert.equal(nextVersion('v1.8.0', ['fix: a', 'feat(web): b']).version, 'v1.9.0');
  assert.equal(nextVersion('v1.8.0', ['feat!: c']).version, 'v2.0.0');
  assert.equal(nextVersion('v1.8.0', ['fix: d'], 'BREAKING CHANGE: z').bump, 'major');
});
