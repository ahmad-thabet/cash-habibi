import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.string().default('http://localhost:3000'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  SESSION_COOKIE_SECURE: bool.default(true),
  ENCRYPTION_KEY: z.string().refine((k) => /^[A-Za-z0-9+/_-]+={0,2}$/.test(k) && Buffer.from(k, 'base64').length === 32, 'must be a base64 encoded 32-byte key (generate one with: openssl rand -base64 32)'),
  ATTACHMENTS_DIR: z.string().default('./data/attachments'),
  ATTACHMENT_MAX_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  SMTP_URL: z.string().optional(),
  SMTP_FROM: z.string().default('ledger@localhost'),
  FX_FRANKFURTER_ENABLED: bool.default(true),
  FX_ERAPI_ENABLED: bool.default(true),
  PRICE_YAHOO_ENABLED: bool.default(true),
  PRICE_COINGECKO_ENABLED: bool.default(true),
  TZ_DEFAULT: z.string().default('Asia/Amman'),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().default(5),
  LOGIN_RATE_LIMIT_WINDOW: z.string().default('1 minute'),
  WEB_DIST: z.string().optional(),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    throw new Error(
      `Invalid environment: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return r.data;
}
