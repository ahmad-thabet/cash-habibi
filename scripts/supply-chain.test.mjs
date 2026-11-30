import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateAudit, licenseOk } from './supply-chain.mjs';

const adv = (over) => ({
  1: {
    id: 1,
    github_advisory_id: 'GHSA-x',
    module_name: 'm',
    severity: 'high',
    vulnerable_versions: '<2',
    patched_versions: '>=2',
    ...over,
  },
});

test('a high advisory with a fix fails; low, unfixed and excepted ones pass', () => {
  assert.equal(evaluateAudit(adv({}), [], '2026-12-01').length, 1);
  assert.equal(evaluateAudit(adv({ severity: 'moderate' }), [], '2026-12-01').length, 0);
  assert.equal(evaluateAudit(adv({ patched_versions: '<0.0.0' }), [], '2026-12-01').length, 0);
  assert.equal(
    evaluateAudit(
      adv({}),
      [{ id: 'GHSA-x', reason: 'not reachable', expires: '2027-01-01' }],
      '2026-12-01',
    ).length,
    0,
  );
});

test('an expired or reasonless exception fails', () => {
  assert.equal(
    evaluateAudit(adv({}), [{ id: 'GHSA-x', reason: 'r', expires: '2026-01-01' }], '2026-12-01')
      .length,
    2,
  );
  assert.ok(evaluateAudit({}, [{ id: 'a', expires: '2027-01-01' }], '2026-12-01').length >= 1);
});

test('licence expressions', () => {
  assert.ok(licenseOk('MIT'));
  assert.ok(licenseOk('(MIT OR GPL-2.0-only)'));
  assert.ok(!licenseOk('SSPL-1.0'));
  assert.ok(!licenseOk('MIT AND Proprietary'));
});
