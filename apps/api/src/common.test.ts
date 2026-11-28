import { describe, expect, it } from 'vitest';
import { isPgError } from './common.js';

describe('isPgError', () => {
  it('matches a Postgres error by SQLSTATE code', () => {
    const err = Object.assign(new Error('duplicate key'), { code: '23505' });
    expect(isPgError(err, '23505')).toBe(true);
  });

  it('matches through a drizzle-style cause chain', () => {
    const pgErr = Object.assign(new Error('duplicate key'), { code: '23505' });
    const wrapped = new Error('Failed query: update categories', { cause: pgErr });
    expect(isPgError(wrapped, '23505')).toBe(true);
    expect(isPgError(new Error('Failed query', { cause: new Error('other') }), '23505')).toBe(
      false,
    );
  });

  it('rejects other codes, missing codes and non-objects', () => {
    expect(isPgError(Object.assign(new Error('fk'), { code: '23503' }), '23505')).toBe(false);
    expect(isPgError(new Error('no code'), '23505')).toBe(false);
    expect(isPgError(null, '23505')).toBe(false);
    expect(isPgError(undefined, '23505')).toBe(false);
    expect(isPgError('23505', '23505')).toBe(false);
    expect(isPgError({ code: 23505 }, '23505')).toBe(false);
  });
});
