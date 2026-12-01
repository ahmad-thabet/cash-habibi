import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  APP_ORIGIN: 'http://localhost:3000',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('SETUP_TOKEN (#313)', () => {
  it('treats an empty value as unset and still rejects a short one', () => {
    expect(loadConfig({ ...base, SETUP_TOKEN: '' }).SETUP_TOKEN).toBeUndefined();
    expect(loadConfig({ ...base, SETUP_TOKEN: 'a-long-enough-token' }).SETUP_TOKEN).toBe(
      'a-long-enough-token',
    );
    expect(() => loadConfig({ ...base, SETUP_TOKEN: 'short' })).toThrow();
  });
});
