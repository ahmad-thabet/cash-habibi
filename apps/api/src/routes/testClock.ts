import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { advanceClock, clock, freezeClock, resetClock } from '../clock.js';

/**
 * Test-only clock control for end-to-end runs. Registered only when TEST_CLOCK_CONTROL=true is set explicitly;
 * in any other configuration these URLs do not exist (404). Never set it on a real instance.
 */
export const testClockRoutes: FastifyPluginAsync = async (app) => {
  app.get('/__test/clock', { schema: { hide: true } }, async () => ({
    now: clock.now().toISOString(),
  }));
  app.post(
    '/__test/clock',
    {
      schema: {
        hide: true,
        body: z
          .object({ freezeAt: z.string().optional(), advanceMs: z.number().int().optional() })
          .strict(),
      },
    },
    async (req) => {
      const b = req.body as { freezeAt?: string; advanceMs?: number };
      if (b.freezeAt) freezeClock(b.freezeAt);
      if (b.advanceMs) advanceClock(b.advanceMs);
      return { now: clock.now().toISOString() };
    },
  );
  app.delete('/__test/clock', { schema: { hide: true } }, async () => {
    resetClock();
    return { now: clock.now().toISOString() };
  });
};
