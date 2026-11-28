import { describe, expect, it } from 'vitest';
import { staleTestDbNames } from './testDbJanitor.js';

const NOW = 1765000000000; // fixed reference instant
const nameAt = (ms: number) => `t_${ms.toString(36)}_abc123`;
const HOUR = 60 * 60 * 1000;

describe('test database janitor (#85)', () => {
  it('matches only the strict t_<base36 millis>_<6 rand> shape', () => {
    const old = nameAt(NOW - 7 * HOUR);
    expect(staleTestDbNames([old], NOW, 6 * HOUR)).toEqual([old]);
  });

  it('keeps databases younger than the minimum age', () => {
    const fresh = nameAt(NOW - HOUR);
    expect(staleTestDbNames([fresh], NOW, 6 * HOUR)).toEqual([]);
  });

  it('can never match ledger or any non-prefixed name', () => {
    const names = [
      'ledger',
      'postgres',
      'template1',
      'neondb',
      't_', // too short
      't_abc', // no random suffix
      't_xyz_abc123', // timestamp part is not a plausible ms value shape but parses; guard by age
      'T_mx0obesi_dftkgi', // wrong case
      'e2e_mx0obesi_dftkgi', // other prefix
      'ledger_t_mx0obesi_dftkgi', // prefix not at start
      't_mx0obesi_dftkgi_extra', // trailing garbage
      "t_'; DROP DATABASE ledger;--_abc123", // injection attempt
    ];
    expect(staleTestDbNames(names, NOW, 0)).toEqual([]);
  });

  it('ignores future timestamps', () => {
    const future = nameAt(NOW + HOUR);
    expect(staleTestDbNames([future], NOW, 0)).toEqual([]);
  });
});
