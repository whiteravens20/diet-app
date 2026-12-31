// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Environment validation. Parsed once at boot; a malformed env fails fast with
 * a clear message rather than surfacing as a runtime error later.
 *
 * A key that is present but blank counts as not set: env templates ship their
 * optional keys as `KEY=`, and such a line must mean "use the default", never
 * "the value is an empty string".
 */
import {
  AiDataPolicy,
  DEFAULT_PROFILES_PER_ACCOUNT,
  FdcDataTypes,
  MAX_PLAN_DAYS,
  MOST_PROFILES_PER_ACCOUNT,
  OperatorAiAccess,
} from '@diet-app/shared';
import { z } from 'zod';
import { bareKey } from '../common/bare-key.js';
import { passwordProblem, signInOf } from '../prisma/application-role.js';
import { describeTrustProxy, parseTrustProxy } from './trust-proxy.js';

const boolFromString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** The operator's key to a service, read as the one an account types is. */
const serviceKey = z.string().overwrite(bareKey);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),

  // OpenAPI/Swagger UI at /api/docs. Off in production by default (the schema
  // dump aids reconnaissance); operators opt in explicitly. Left unset, it
  // resolves to `true` outside production — see validateEnv.
  SWAGGER_ENABLED: z.enum(['true', 'false']).optional(),

  DATABASE_URL: z.string().url(),

  JWT_ACCESS_SECRET: z.string().min(16),
  // Secret for the reviewer-session cookie. Optional: when unset, a key derived
  // from DATA_ENCRYPTION_SECRET is used, so the cookie never shares a key with
  // user access tokens. Set it to rotate reviewer sessions on their own. See
  // review/session.ts.
  REVIEWER_SESSION_SECRET: z.string().min(16).optional(),
  // Lifetimes in seconds: an access token between a minute and a day, a
  // refresh token between an hour and a year.
  JWT_ACCESS_TTL: z.coerce.number().int().min(60).max(86_400).default(900),
  JWT_REFRESH_TTL: z.coerce.number().int().min(3_600).max(31_536_000).default(2_592_000),
  // The longest a session lasts, however often it is used: after it the
  // account signs in again. Ninety days.
  JWT_SESSION_TTL: z.coerce.number().int().min(3_600).max(63_072_000).default(7_776_000),
  PASSWORD_HASH_ROUNDS: z.coerce.number().int().min(8).max(15).default(12),

  // 64 hex chars = 32 bytes for AES-256-GCM.
  AI_KEY_ENCRYPTION_SECRET: z.string().regex(/^[0-9a-fA-F]{64}$/, '64 hex chars required'),
  // Master secret for encrypting user PII at rest (email) and peppering
  // password hashes. Purpose-specific keys are HKDF-derived from it.
  DATA_ENCRYPTION_SECRET: z.string().regex(/^[0-9a-fA-F]{64}$/, '64 hex chars required'),

  AI_DEFAULT_PROVIDER: z.enum(['openai', 'anthropic', 'openrouter', 'ollama']).optional(),
  AI_DEFAULT_MODEL: z.string().optional(),
  // Per-user monthly quota for `aiMode='admin'` users (rolling 30 days).
  // 'byok' and 'none' users do not consume this. Set to 0 to deny the admin
  // mode entirely without unsetting AI_DEFAULT_PROVIDER.
  AI_ADMIN_USER_MONTHLY_LIMIT: z.coerce.number().int().min(0).max(1_000_000).default(40),
  // The same window for all users together: the one number that bounds what
  // the operator's provider can be asked for, however many accounts exist.
  AI_ADMIN_INSTANCE_MONTHLY_LIMIT: z.coerce.number().int().min(0).max(100_000_000).default(1000),
  // Which accounts may use the operator's provider at all: every account, the
  // ones whose address is confirmed (without mail every address is, at
  // sign-up), or the ones the operator approved in the admin panel.
  AI_ADMIN_ACCESS: OperatorAiAccess.default('approved'),
  // Accounts younger than this many days share a part of the instance's limit
  // between them, so that a wave of new accounts cannot use all of it. 0 makes
  // no account new.
  AI_ADMIN_NEW_ACCOUNT_DAYS: z.coerce.number().int().min(0).max(365).default(7),
  // That part, in percent of AI_ADMIN_INSTANCE_MONTHLY_LIMIT.
  AI_ADMIN_NEW_ACCOUNTS_PERCENT: z.coerce.number().int().min(0).max(100).default(10),
  OPENAI_API_KEY: serviceKey.optional(),
  ANTHROPIC_API_KEY: serviceKey.optional(),
  OPENROUTER_API_KEY: serviceKey.optional(),
  // Which of OpenRouter's endpoints may serve a request made with the
  // instance's key: any, only those that do not train on its data, or only
  // those that keep none. The other providers have no such choice.
  AI_ADMIN_DATA_POLICY: AiDataPolicy.default('no_training'),
  OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
  // Whether/how a user may point their own BYOK Ollama config at a host:
  //   off       — users can't configure Ollama (operator default still serves
  //               admin-mode users).
  //   allowlist — (default) only OLLAMA_BASE_URL's host + OLLAMA_ALLOWED_HOSTS.
  //   public    — any host except internal/private/loopback ranges.
  // See packages/shared OllamaUserPolicy and apps/api/src/ai/ollama-url.ts.
  OLLAMA_USER_POLICY: z.enum(['off', 'allowlist', 'public']).default('allowlist'),
  // SSRF allowlist for user-supplied Ollama base URLs (the `/ai/test` probe and
  // persisted BYOK configs) when OLLAMA_USER_POLICY=allowlist. Comma-separated
  // `host` or `host:port` entries. OLLAMA_BASE_URL's host is always allowed;
  // this only widens the set for operators who let users point BYOK elsewhere.
  OLLAMA_ALLOWED_HOSTS: z.string().optional(),

  // USDA FoodData Central importer (admin-triggered). `DEMO_KEY` is FDC's public
  // rate-limited key; operators set a real key for bulk imports.
  FDC_API_KEY: serviceKey.default('DEMO_KEY'),
  FDC_DATA_TYPES: FdcDataTypes.default('Foundation'),

  // Whether a barcode the instance does not hold is asked of Open Food Facts,
  // in the instance's name.
  OPEN_FOOD_FACTS_LOOKUPS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // The countries whose products the worker imports from the export once a
  // week, as Open Food Facts writes them (`poland,germany`). Unset, nothing is
  // imported.
  OPEN_FOOD_FACTS_COUNTRIES: z
    .string()
    .regex(
      /^\s*[a-z-]+\s*(,\s*[a-z-]+\s*)*$/,
      'names of countries as Open Food Facts writes them, separated by commas: poland,germany',
    )
    .optional()
    .transform((names) =>
      names === undefined ? [] : [...new Set(names.split(',').map((name) => name.trim()))],
    ),
  // Where Open Food Facts answers and where its export lies: a mirror, or a
  // stand-in for a test.
  OPEN_FOOD_FACTS_URL: z.string().url().default('https://world.openfoodfacts.org'),
  OPEN_FOOD_FACTS_EXPORT_URL: z
    .string()
    .url()
    .default('https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz'),

  // Override the curated `data/` directory location (tests / non-standard
  // layouts). Read by the non-DI CLI path helper `admin/seed/data-hash.ts`.
  SEED_DATA_DIR: z.string().optional(),

  TURNSTILE_ENABLED: boolFromString,
  // Public site key — safe to expose to the browser via GET /api/config. The
  // secret key never leaves the server.
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),

  // A window of zero seconds or a limit of zero requests would refuse every
  // request, so both have a floor of one.
  RATE_LIMIT_WINDOW: z.coerce.number().int().min(1).max(3_600).default(60),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).default(120),
  // Whose word is taken for a client's address: off, a number of proxies, or
  // their addresses. See config/trust-proxy.ts.
  TRUST_PROXY: z.string().optional(),

  // Log a statement the database took this many milliseconds or longer over,
  // without its values. Unset: no statement is timed.
  SLOW_QUERY_MS: z.coerce.number().int().min(1).max(600_000).optional(),

  // How many profiles an account may hold. An account that has more than a
  // lowered number keeps them, and can add none.
  MAX_PROFILES_PER_ACCOUNT: z.coerce
    .number()
    .int()
    .min(1)
    .max(MOST_PROFILES_PER_ACCOUNT)
    .default(DEFAULT_PROFILES_PER_ACCOUNT),

  // The most times one recipe appears in a plan whose request names no number
  // of its own. Unset, such a plan is held to the limits of its profile only.
  DEFAULT_MAX_REPEATS_PER_RECIPE: z.coerce.number().int().min(1).max(MAX_PLAN_DAYS).optional(),

  // What the operator publishes about the instance. Served by GET /api/config,
  // so a change takes effect on restart, without rebuilding the web app.
  // Where the footer's "support us" link points, an https address; unset uses the project's page.
  SUPPORT_URL: z.string().url().startsWith('https://').optional(),
  // An e-mail address shown on the terms page; unset shows that none was published.
  OPERATOR_CONTACT: z.string().email().max(200).optional(),
  // Where the landing page's card about the Android app leads: the page the app is
  // downloaded from, an https address; unset shows no such card.
  ANDROID_APP_URL: z.string().url().startsWith('https://').optional(),
  // Version label shown in the footer; unset uses the package version.
  APP_VERSION: z.string().max(40).optional(),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default('no-reply@diet-app.local'),
  // On a port that begins in the clear, the connection must be upgraded with
  // STARTTLS before the password or a mail goes over it. Off only where the
  // path to the mail server is trusted: a relay on the same host or network.
  SMTP_REQUIRE_TLS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  // Admin panel. Fail-closed: when ADMIN_PASSWORD is empty or left at
  // the placeholder, every /api/admin/* route returns 403 — no JWT, no user.
  ADMIN_USER: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().default(''),
  // For an administrator who lost the authenticator app: while this is on,
  // the administrator's second factor is removed when the API starts, and
  // none can be set up. Off again once the panel is open.
  ADMIN_SECOND_FACTOR_RESET: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // Where the instance writes its own files (its library of recipes and the
  // names of ingredients it gave) from the database after every ship, restore
  // and update of the catalogue, and what a restore reads back.
  INSTANCE_DATA_DIR: z.string().default('instance-data'),

  // Where the `mirror` service reports how its copy of those files stands, for
  // the panel. Read here and written by the service alone.
  MIRROR_REPORT_DIR: z.string().default('mirror-report'),
});

/**
 * What the worker is told: the settings its jobs read. Of the instance's
 * secrets that is the database's password alone, in its address, so a worker
 * taken over can sign no session, open no stored key or address and use no
 * provider. The Compose files hand it these and nothing else of `.env`.
 */
export const workerEnvSchema = envSchema.pick({
  NODE_ENV: true,
  DATABASE_URL: true,
  SLOW_QUERY_MS: true,
  OPERATOR_CONTACT: true,
  OPEN_FOOD_FACTS_LOOKUPS: true,
  OPEN_FOOD_FACTS_COUNTRIES: true,
  OPEN_FOOD_FACTS_URL: true,
  OPEN_FOOD_FACTS_EXPORT_URL: true,
});

/** Sentinel password meaning "admin panel disabled". */
export const ADMIN_PASSWORD_PLACEHOLDER = 'CHANGE_ME_IMMEDIATELY';

/** Below this length the boot log warns: wrong guesses are slowed down, not made impossible. */
const ADMIN_PASSWORD_ADVISED_LENGTH = 16;
/** Under this the API does not start in production with the panel enabled. */
const ADMIN_PASSWORD_MIN_LENGTH = 12;

/** Whether ADMIN_PASSWORD has been set to a real value. */
export function isAdminEnabled(env: Pick<Env, 'ADMIN_PASSWORD'>): boolean {
  const p = env.ADMIN_PASSWORD;
  return p.length > 0 && p !== ADMIN_PASSWORD_PLACEHOLDER;
}

// `SWAGGER_ENABLED` is parsed as an optional string flag but resolved to a
// firm boolean by validateEnv (NODE_ENV-aware default), so the runtime type
// the rest of the app sees is always a boolean.
export type Env = Omit<z.infer<typeof envSchema>, 'SWAGGER_ENABLED'> & {
  SWAGGER_ENABLED: boolean;
};

/** The settings the worker has. What runs in it reads them by this type, so that one it is not told is not read there. */
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/**
 * Whether ConfigModule skips the env files on disk. A test run supplies its
 * whole environment explicitly, so a developer's own `.env` (a real SMTP host,
 * provider keys, the development database) can never reach a test.
 */
// eslint-disable-next-line no-restricted-syntax -- decides where configuration is read from, before ConfigService exists
export const IGNORE_ENV_FILES = process.env.NODE_ENV === 'test';

const HOW_TO_GENERATE =
  'Run `sh scripts/init-env.sh` for a new install, or generate one value with `openssl rand -hex 32`.';

/** The secrets the template ships blank and `scripts/init-env.sh` fills in. */
const GENERATED_SECRETS = new Set([
  'JWT_ACCESS_SECRET',
  'AI_KEY_ENCRYPTION_SECRET',
  'DATA_ENCRYPTION_SECRET',
]);

/** The secrets no two of which may hold one value, in the order of what a change of each costs. */
const EACH_ITS_OWN = [
  'REVIEWER_SESSION_SECRET',
  'JWT_ACCESS_SECRET',
  'AI_KEY_ENCRYPTION_SECRET',
  'DATA_ENCRYPTION_SECRET',
] as const;

/** Why a secret cannot have been generated at random, or null when it looks random. */
function whyNotRandom(value: string): string | null {
  if (/change[-_ ]?me/i.test(value)) return 'is a template placeholder';
  if (new Set(value).size < 8) return 'has too little variety to be a random value';
  return null;
}

/**
 * The database's password, of the role the process is given: with a
 * template's, whoever else sits on the database's network could sign in as the
 * application. A development database on the machine itself keeps the
 * template's.
 */
function databaseProblems(env: Pick<WorkerEnv, 'NODE_ENV' | 'DATABASE_URL'>): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const reason = passwordProblem(signInOf(env.DATABASE_URL)?.password ?? '');
  return reason
    ? [
        `  DATABASE_URL: its password ${reason}. Set POSTGRES_APP_PASSWORD in .env: docs/ops/deployment.md, "The database's roles".`,
      ]
    : [];
}

/**
 * Secrets that sign tokens and encrypt stored data. A value copied from a
 * template is public knowledge: with it anyone can mint a session or read the
 * stored addresses, so the API does not start on one. Tests are exempt; they
 * use fixed values on a throwaway database.
 */
function secretProblems(env: z.infer<typeof envSchema>): string[] {
  if (env.NODE_ENV === 'test') return [];
  const problems: string[] = [];
  const check = (key: string, value: string | undefined, minLength: number) => {
    if (value === undefined) return;
    const reason =
      value.length < minLength ? `is shorter than ${minLength} characters` : whyNotRandom(value);
    if (reason) problems.push(`  ${key}: ${reason}. ${HOW_TO_GENERATE}`);
  };
  check('JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET, 32);
  check('REVIEWER_SESSION_SECRET', env.REVIEWER_SESSION_SECRET, 32);
  check('AI_KEY_ENCRYPTION_SECRET', env.AI_KEY_ENCRYPTION_SECRET, 64);
  check('DATA_ENCRYPTION_SECRET', env.DATA_ENCRYPTION_SECRET, 64);
  // One value for two purposes: whoever learns it by one of them has the other
  // as well. Of two that share one, the one that is easier to change is named:
  // the last can never be changed once there are accounts.
  EACH_ITS_OWN.forEach((key, at) => {
    const same = EACH_ITS_OWN.slice(at + 1).find((other) => env[other] === env[key]);
    if (env[key] === undefined || !same) return;
    const how =
      key === 'REVIEWER_SESSION_SECRET' ? 'Leave it blank to have one derived.' : HOW_TO_GENERATE;
    problems.push(`  ${key}: must differ from ${same}. ${how}`);
  });
  problems.push(...databaseProblems(env));
  // The one password that opens the catalogue, the curation queue and the
  // instance's settings. In production it is at least as long as an
  // account's has to be; leaving it empty keeps the panel closed.
  if (
    env.NODE_ENV === 'production' &&
    isAdminEnabled(env) &&
    env.ADMIN_PASSWORD.length < ADMIN_PASSWORD_MIN_LENGTH
  ) {
    problems.push(
      `  ADMIN_PASSWORD: is shorter than ${ADMIN_PASSWORD_MIN_LENGTH} characters. Choose a longer one, or leave it empty to keep the admin panel closed.`,
    );
  }
  return problems;
}

/** `KEY=` in an env file means "not set". */
function withoutBlanks(raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(raw).filter(([, value]) => !(typeof value === 'string' && value.trim() === '')),
  );
}

/** The settings `schema` names, as they are given; refused with every one that is missing or wrong. */
function settingsOf<S extends z.ZodType>(schema: S, raw: Record<string, unknown>): z.infer<S> {
  const given = withoutBlanks(raw);
  const result = schema.safeParse(given);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => {
        const key = i.path.join('.');
        // A setting that has to be there and is not: said so, and for a secret, how to make one.
        if (!(key in given))
          return `  ${key}: is not set.${GENERATED_SECRETS.has(key) ? ` ${HOW_TO_GENERATE}` : ''}`;
        return `  ${key}: ${i.message}`;
      })
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

/** Refuse to start for `problems`, where there are any. */
function refuseWeak(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new Error(`Refusing to start with secrets that are not secret:\n${problems.join('\n')}`);
  }
}

/** @nestjs/config `validate` hook of the worker. */
export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const env = settingsOf(workerEnvSchema, raw);
  refuseWeak(databaseProblems(env));
  return env;
}

/** @nestjs/config `validate` hook of the API. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const env = settingsOf(envSchema, raw);
  refuseWeak(secretProblems(env));
  try {
    parseTrustProxy(env.TRUST_PROXY);
  } catch (err) {
    throw new Error(`Invalid environment configuration:\n  TRUST_PROXY: ${(err as Error).message}`);
  }
  const { SWAGGER_ENABLED, ...rest } = env;
  return {
    ...rest,
    // Explicit flag wins; otherwise on everywhere except production.
    SWAGGER_ENABLED:
      SWAGGER_ENABLED !== undefined ? SWAGGER_ENABLED === 'true' : rest.NODE_ENV !== 'production',
  };
}

/** Who `AI_ADMIN_ACCESS` lets use the operator's provider, as the start-up summary says it. */
const ACCESS_WORDS: Record<OperatorAiAccess, string> = {
  everyone: 'every account',
  confirmed: 'the accounts with a confirmed address',
  approved: 'the accounts approved in the admin panel',
};

/** Which of OpenRouter's endpoints `AI_ADMIN_DATA_POLICY` lets serve a request, as the start-up summary says it. */
const POLICY_WORDS: Record<AiDataPolicy, string> = {
  any: 'any endpoint',
  no_training: 'only endpoints that do not train on the data',
  no_retention: 'only endpoints that keep no data',
};

/** How many calls of the instance's limit the new accounts may make together. */
export function newAccountsLimit(
  env: Pick<Env, 'AI_ADMIN_INSTANCE_MONTHLY_LIMIT' | 'AI_ADMIN_NEW_ACCOUNTS_PERCENT'>,
): number {
  return Math.floor(
    (env.AI_ADMIN_INSTANCE_MONTHLY_LIMIT * env.AI_ADMIN_NEW_ACCOUNTS_PERCENT) / 100,
  );
}

/**
 * What an operator should know about how this instance is set up, one line per
 * point, logged once at boot. Lines that start with `!` deserve attention.
 */
export function describePosture(
  env: Pick<
    Env,
    | 'NODE_ENV'
    | 'APP_URL'
    | 'ADMIN_PASSWORD'
    | 'ADMIN_SECOND_FACTOR_RESET'
    | 'SMTP_HOST'
    | 'SMTP_PORT'
    | 'SMTP_REQUIRE_TLS'
    | 'AI_DEFAULT_PROVIDER'
    | 'AI_ADMIN_DATA_POLICY'
    | 'AI_ADMIN_USER_MONTHLY_LIMIT'
    | 'AI_ADMIN_INSTANCE_MONTHLY_LIMIT'
    | 'AI_ADMIN_ACCESS'
    | 'AI_ADMIN_NEW_ACCOUNT_DAYS'
    | 'AI_ADMIN_NEW_ACCOUNTS_PERCENT'
    | 'SWAGGER_ENABLED'
    | 'TRUST_PROXY'
  >,
): string[] {
  const https = env.APP_URL.startsWith('https://');
  return [
    `environment: ${env.NODE_ENV}`,
    https
      ? `public origin: ${env.APP_URL}`
      : `! public origin ${env.APP_URL} is not https: session cookies travel unprotected outside a trusted network`,
    !isAdminEnabled(env)
      ? 'admin panel: disabled (ADMIN_PASSWORD not set)'
      : env.ADMIN_PASSWORD.length < ADMIN_PASSWORD_ADVISED_LENGTH
        ? `! admin panel: enabled with a password shorter than ${ADMIN_PASSWORD_ADVISED_LENGTH} characters; it guards the AI keys and the catalogue`
        : 'admin panel: enabled',
    ...(env.ADMIN_SECOND_FACTOR_RESET
      ? [
          '! admin panel: the second factor is removed at every start and none can be set up (ADMIN_SECOND_FACTOR_RESET=true); switch it off once the panel is open again',
        ]
      : []),
    !env.SMTP_HOST
      ? 'mail: not configured (accounts are verified on sign-up, no password reset)'
      : env.SMTP_PORT === 465 || env.SMTP_REQUIRE_TLS
        ? `mail: ${env.SMTP_HOST}:${env.SMTP_PORT}, encrypted`
        : `! mail: ${env.SMTP_HOST}:${env.SMTP_PORT} without TLS (SMTP_REQUIRE_TLS=false): the mail password and every reset link cross that path in the clear`,
    env.AI_DEFAULT_PROVIDER
      ? `operator AI provider: ${env.AI_DEFAULT_PROVIDER}${env.AI_DEFAULT_PROVIDER === 'openrouter' ? ` (${POLICY_WORDS[env.AI_ADMIN_DATA_POLICY]})` : ''}, for ${ACCESS_WORDS[env.AI_ADMIN_ACCESS]}, at most ${env.AI_ADMIN_USER_MONTHLY_LIMIT} calls per user and ${env.AI_ADMIN_INSTANCE_MONTHLY_LIMIT} for the whole instance in 30 days` +
        (env.AI_ADMIN_NEW_ACCOUNT_DAYS > 0
          ? `, ${newAccountsLimit(env)} of them for the accounts younger than ${env.AI_ADMIN_NEW_ACCOUNT_DAYS} days together`
          : '')
      : 'operator AI provider: none',
    ...(env.AI_DEFAULT_PROVIDER &&
    env.AI_DEFAULT_PROVIDER !== 'openrouter' &&
    env.AI_ADMIN_DATA_POLICY !== 'no_training'
      ? [
          `! operator AI provider: AI_ADMIN_DATA_POLICY=${env.AI_ADMIN_DATA_POLICY} binds OpenRouter alone, and the provider is ${env.AI_DEFAULT_PROVIDER}`,
        ]
      : []),
    ...(env.AI_DEFAULT_PROVIDER && env.AI_ADMIN_ACCESS === 'confirmed' && !env.SMTP_HOST
      ? [
          '! operator AI provider: AI_ADMIN_ACCESS=confirmed without mail lets every account in, since an address counts as confirmed at sign-up',
        ]
      : []),
    env.SWAGGER_ENABLED && env.NODE_ENV === 'production'
      ? '! API documentation is served at /api/docs on a production instance'
      : `API documentation: ${env.SWAGGER_ENABLED ? 'served at /api/docs' : 'off'}`,
    // Neither the API nor the web server speaks https: an https origin is a proxy's.
    describeTrustProxy(parseTrustProxy(env.TRUST_PROXY), https),
  ];
}
