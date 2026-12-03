import { readFileSync } from 'node:fs';
import { z } from 'zod';

// Same rule as the web build: the newest `## vX.Y.Z` heading in CHANGELOG.md (copied into
// the image), so /healthz reports the deployed version without the platform setting APP_VERSION.
function changelogVersion(): string {
  try {
    const log = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
    return /^## (v\d+\.\d+\.\d+\S*)/m.exec(log)?.[1] ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z
  .object({
    DATABASE_URL: z.string().min(1),
    APP_ORIGIN: z.string().default('http://localhost:3000'),
    PORT: z.coerce.number().int().default(3000),
    HOST: z.string().default('0.0.0.0'),
    SESSION_COOKIE_SECURE: bool.default(true),
    ENCRYPTION_KEY: z
      .string()
      .refine(
        (k) => /^[A-Za-z0-9+/_-]+={0,2}$/.test(k) && Buffer.from(k, 'base64').length === 32,
        'must be a base64 encoded 32-byte key (generate one with: openssl rand -base64 32)',
      ),
    // #100: in-app backups are written under this folder (a sub-folder per setting). Mount it as a volume.
    BACKUP_DIR: z.string().default('./data/backups'),
    APP_VERSION: z.string().default(changelogVersion()),
    ATTACHMENTS_DIR: z.string().default('./data/attachments'),
    ATTACHMENT_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(10 * 1024 * 1024),
    // M9: attachment bytes live behind the Storage interface. 'local' is the default; 's3' points at any
    // S3-compatible service (Garage, MinIO, R2, B2) purely through env, no code change.
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default('garage'),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: bool.default(true),
    SMTP_URL: z.string().optional(),
    SMTP_FROM: z.string().default('cash-habibi@localhost'),
    FX_FRANKFURTER_ENABLED: bool.default(true),
    FX_ERAPI_ENABLED: bool.default(true),
    PRICE_YAHOO_ENABLED: bool.default(true),
    PRICE_COINGECKO_ENABLED: bool.default(true),
    // v1.6.0: import categorization rules (#76). On by default since v1.7.0 (#95), existing instances included; set false to hide the feature and get v1.5.0 import behavior.
    IMPORT_RULES_ENABLED: bool.default(true),
    // v1.7.0: budget threshold alerts (#96). Kill-switch: on by default, but nothing fires until a user opts in.
    BUDGET_ALERTS_ENABLED: bool.default(true),
    // M9: cadence of the scheduled refresh jobs, in hours. 0 means every hourly tick.
    // #119: receipt scanning with a local OCR sidecar (compose profile "ocr"). Off by default; nothing leaves the server.
    RECEIPT_OCR_ENABLED: bool.default(false),
    RECEIPT_OCR_URL: z.string().url().default('http://ocr:8080'),
    RECEIPT_OCR_LANGS: z
      .string()
      .regex(/^[a-z]{3}(\+[a-z]{3})*$/)
      .default('eng+ara'),
    RECEIPT_OCR_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(300).default(60),
    // #117: months of activity log to keep. 0 keeps everything.
    ACTIVITY_RETENTION_MONTHS: z.coerce.number().int().min(0).max(120).default(12),
    FX_REFRESH_INTERVAL_HOURS: z.coerce.number().min(0).default(24),
    PRICE_REFRESH_INTERVAL_HOURS: z.coerce.number().min(0).default(24),
    TZ_DEFAULT: z.string().default('Asia/Amman'),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().default(5),
    LOGIN_RATE_LIMIT_WINDOW: z.string().default('1 minute'),
    // #313: first-run setup only succeeds with this token. When unset, a random one is generated at boot
    // and printed to the log while no user exists, so a zero-config install is still protected.
    // An empty value (compose passes SETUP_TOKEN= when unset) means unset.
    SETUP_TOKEN: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(16).max(128).optional(),
    ),
    // v1.9.0: generic OpenID Connect sign-in (#110). Off by default; nothing is reachable until an admin configures a provider.
    SSO_ENABLED: bool.default(false),
    // Break-glass (#110): true re-enables local password login even if an admin switched it off, without database access.
    LOCAL_LOGIN_FORCE: bool.default(false),
    // #111: requests per minute allowed for each personal access token.
    TOKEN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
    // #112: true also blocks private LAN addresses for outgoing webhooks. Link-local and cloud metadata addresses are always blocked.
    WEBHOOK_BLOCK_PRIVATE: bool.default(false),
    // v1.12.0 (#135): test-only clock control for e2e runs. Never set on a real instance.
    TEST_CLOCK_CONTROL: bool.default(false),
    WEB_DIST: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.STORAGE_DRIVER !== 's3') return;
    for (const k of [
      'S3_ENDPOINT',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ] as const)
      if (!v[k])
        ctx.addIssue({ code: 'custom', path: [k], message: `required when STORAGE_DRIVER=s3` });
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
