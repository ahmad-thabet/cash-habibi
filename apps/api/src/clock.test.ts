import { afterEach, afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceClock, clock, freezeClock, resetClock, todayIn } from './clock.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

afterEach(() => resetClock());

describe('clock', () => {
  it('follows the system clock by default', () => {
    expect(Math.abs(clock.ms() - Date.now())).toBeLessThan(1000);
  });
  it('freezes, advances and resets', () => {
    freezeClock('2026-02-28T23:30:00Z');
    expect(clock.now().toISOString()).toBe('2026-02-28T23:30:00.000Z');
    advanceClock(60 * 60 * 1000);
    expect(clock.now().toISOString()).toBe('2026-03-01T00:30:00.000Z');
    resetClock();
    expect(clock.now().getFullYear()).toBeGreaterThanOrEqual(2026);
  });
  it('drives todayIn across a month end and a time zone', () => {
    freezeClock('2028-02-28T23:30:00Z');
    expect(todayIn('UTC')).toBe('2028-02-28');
    expect(todayIn('Asia/Amman')).toBe('2028-02-29'); // leap day, already tomorrow in Amman
  });
});

describe('test clock control route', () => {
  let off: TestEnv;
  let on: TestEnv;
  beforeAll(async () => {
    off = await createTestEnv();
    on = await createTestEnv({ TEST_CLOCK_CONTROL: 'true' });
  });
  afterAll(async () => {
    await off.close();
    await on.close();
  });
  it('does not exist unless TEST_CLOCK_CONTROL=true', async () => {
    const c = client(off.app);
    expect((await c.req('GET', '/__test/clock', undefined, { csrf: false })).statusCode).toBe(404);
    const p = await c.req('POST', '/__test/clock', { freezeAt: '2030-01-01T00:00:00Z' });
    expect(p.statusCode).toBe(404);
    expect(Math.abs(clock.ms() - Date.now())).toBeLessThan(1000);
  });
  it('freezes and resets when enabled', async () => {
    const c = client(on.app);
    const r = await c.req('POST', '/__test/clock', { freezeAt: '2030-01-01T00:00:00Z' });
    expect(r.json().now).toBe('2030-01-01T00:00:00.000Z');
    const d = await c.req('DELETE', '/__test/clock');
    expect(new Date(d.json().now).getFullYear()).toBeGreaterThanOrEqual(2026);
  });
});
