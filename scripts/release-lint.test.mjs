// Tests for the mobile-scope filter: mobile commits ship as mobile-vX.Y.Z and must never
// raise a web version bump, including a breaking mobile change.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MOBILE_SCOPED, nextVersion, webVersionSubjects } from './release-lint.mjs';

describe('MOBILE_SCOPED', () => {
  it('matches conventional commits with the mobile scope', () => {
    assert.ok(MOBILE_SCOPED.test('feat(mobile): walking skeleton (#431)'));
    assert.ok(MOBILE_SCOPED.test('chore(mobile): release hardening (#443)'));
    assert.ok(MOBILE_SCOPED.test('feat(mobile)!: drop old auth'));
  });

  it('does not match other scopes or unscoped commits', () => {
    assert.ok(!MOBILE_SCOPED.test('feat(api): native token auth (#434)'));
    assert.ok(!MOBILE_SCOPED.test('feat: web dashboard'));
    assert.ok(!MOBILE_SCOPED.test('mobile: not conventional'));
    assert.ok(!MOBILE_SCOPED.test('Merge pull request #1'));
  });
});

describe('webVersionSubjects', () => {
  it('drops mobile-scoped commits and keeps the rest', () => {
    const mixed = ['feat(mobile): app (#431)', 'feat(api): tokens (#434)', 'fix: web bug'];
    assert.deepEqual(webVersionSubjects(mixed), ['feat(api): tokens (#434)', 'fix: web bug']);
  });
});

describe('nextVersion with filtered subjects', () => {
  it('a mobile-only milestone computes a plain patch (and the workflow skips tagging instead)', () => {
    const subjects = webVersionSubjects(['feat(mobile): app (#431)', 'feat(mobile)!: big change']);
    assert.deepEqual(subjects, []);
    // No feat/breaking remains: worst case is a patch, and release-on-main.yml skips the tag
    // entirely when every conventional commit since the last tag is mobile-scoped.
    assert.equal(nextVersion('v1.20.0', subjects).version, 'v1.20.1');
  });

  it('a mixed milestone still bumps the web version from non-mobile commits', () => {
    const subjects = webVersionSubjects(['feat(mobile): app (#431)', 'feat(api): tokens (#434)']);
    assert.equal(nextVersion('v1.20.0', subjects).version, 'v1.21.0');
  });

  it('a breaking mobile commit alone is not a web major', () => {
    const subjects = webVersionSubjects(['feat(mobile)!: drop old mobile auth']);
    assert.equal(nextVersion('v1.20.0', subjects).bump, 'patch');
  });
});
