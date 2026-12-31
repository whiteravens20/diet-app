// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  describePosture,
  envSchema,
  validateEnv,
  validateWorkerEnv,
  workerEnvSchema,
} from './env.js';

/** A complete, valid environment as an operator would have after generating secrets. */
const valid = (overrides: Record<string, string | undefined> = {}): Record<string, unknown> => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://diet_api:5b8e1f27c94a06d3e1b7f58a2c69d04e@postgres:5432/diet_app',
  JWT_ACCESS_SECRET: '6f1c9a04b7d2e85a3c41f09d7be26a58c3d90e17f4a2b6c8',
  AI_KEY_ENCRYPTION_SECRET: '3a7f19c2e84b06d5f1a92c7e4b8d03f6a15c9e27d4b80f36c1a5e97d2b4f8063',
  DATA_ENCRYPTION_SECRET: 'c94e1b7a26f8d03559ae4c17b2f60d8e3a71c5f924be06d8a3f17c92e5b40d16',
  ...overrides,
});

/**
 * The settings the Compose files interpolate, each with the value they fall back to
 * (`${KEY:-value}`), or undefined where they give none (`${KEY}`, or `${KEY:?why}` for one Compose
 * refuses to go without).
 */
function composeDefaults(): Record<string, string | undefined> {
  const found: Record<string, string | undefined> = {};
  for (const file of ['docker-compose.prod.yml', 'docker-compose.yml']) {
    const text = readFileSync(resolve(__dirname, '../../../../infra', file), 'utf8');
    // A comment may show the syntax: only what Compose reads counts.
    const read = text
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    // `$${` is a `$` Compose leaves alone, as in the script it carries.
    for (const [, key, fallback] of read.matchAll(
      /(?<!\$)\$\{([A-Z][A-Z0-9_]*)(?::-([^}]*)|:\?[^}]*)?\}/g,
    )) {
      found[key!] ??= fallback;
    }
  }
  return found;
}

/** The services of a Compose file, each with the lines of its block, comments left out. */
function servicesOf(file: string): Map<string, string[]> {
  const text = readFileSync(resolve(__dirname, '../../../../infra', file), 'utf8');
  const services = new Map<string, string[]>();
  let inServices = false;
  let current: string[] | null = null;
  for (const line of text.split('\n')) {
    if (/^\s*#/.test(line) || line.trim() === '') continue;
    if (/^\S/.test(line)) {
      inServices = line.startsWith('services:');
      current = null;
      continue;
    }
    const name = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (inServices && name) {
      current = [];
      services.set(name[1]!, current);
    } else if (current) current.push(line);
  }
  return services;
}

/** What a service of a Compose file publishes on the host, as its `ports:` list writes it. */
function publishedBy(lines: readonly string[]): string[] {
  const at = lines.findIndex((line) => /^ {4}ports:/.test(line));
  if (at < 0) return [];
  const listed: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const item = /^ {6}- '?([^']+?)'?\s*$/.exec(line);
    if (!item) break;
    listed.push(item[1]!);
  }
  return listed;
}

/** The settings a service of a Compose file is told by name, in its `environment:`. */
function toldTo(lines: readonly string[]): string[] {
  const at = lines.findIndex((line) => /^ {4}environment:\s*$/.test(line));
  if (at < 0) return [];
  const told: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const name = /^ {6}([A-Z][A-Z0-9_]*):/.exec(line);
    if (!name) break;
    told.push(name[1]!);
  }
  return told;
}

describe('the Compose files', () => {
  const FILES = ['docker-compose.prod.yml', 'docker-compose.yml'];

  it("publish every port on the loopback alone, the reverse proxy's excepted", () => {
    const published = FILES.flatMap((file) =>
      [...servicesOf(file)]
        .filter(([service]) => service !== 'traefik')
        .flatMap(([service, lines]) =>
          publishedBy(lines).map((port) => `${file} ${service} ${port}`),
        ),
    );
    expect(published.length).toBeGreaterThanOrEqual(4);
    for (const port of published) expect(port).toMatch(/ 127\.0\.0\.1:/);
  });

  it("confine the three services that run the application: a read-only root, /tmp in memory, no capability, no new privilege, the image's own user", () => {
    for (const file of FILES)
      for (const service of ['api', 'worker', 'web']) {
        const block = servicesOf(file).get(service);
        expect(block, `${file} ${service}`).toBeDefined();
        const lines = block!.join('\n');
        expect(lines, `${file} ${service}`).toMatch(/^ {4}read_only: true$/m);
        expect(lines, `${file} ${service}`).toMatch(/^ {4}tmpfs: \[(?:'\/tmp'|\/tmp)[,\]]/m);
        expect(lines, `${file} ${service}`).toMatch(/^ {4}cap_drop: \[ALL\]$/m);
        expect(lines, `${file} ${service}`).toMatch(
          /^ {4}security_opt: \['no-new-privileges:true'\]$/m,
        );
        expect(lines, `${file} ${service}`).not.toMatch(/^ {4}user:/m);
      }
  });

  it('leave no service a capability it was not seen to need, nor a way to a new privilege', () => {
    /** What each service may still do as root; none for one that is not here. */
    const KEPT: Record<string, string> = {
      postgres: '[CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID]',
      'data-init': '[CHOWN, DAC_OVERRIDE]',
      mirror: '[DAC_OVERRIDE]',
    };
    for (const file of [...FILES, 'docker-compose.dev.yml']) {
      const services = servicesOf(file);
      expect(services.size, file).toBeGreaterThanOrEqual(2);
      for (const [service, block] of services) {
        const lines = block.join('\n');
        expect(lines, `${file} ${service}`).toMatch(/^ {4}cap_drop: \[ALL\]$/m);
        expect(lines, `${file} ${service}`).toMatch(
          /^ {4}security_opt: \['no-new-privileges:true'\]$/m,
        );
        expect(/^ {4}cap_add: (.*)$/m.exec(lines)?.[1], `${file} ${service}`).toBe(KEPT[service]);
        // It would take the rest of this back, whatever stands beside it.
        expect(lines, `${file} ${service}`).not.toMatch(/^ {4}privileged:/m);
      }
    }
  });

  it('give every service a limit of memory and one of processes, and .env a say in the memory of those an instance outgrows', () => {
    const LIMITS: Record<string, readonly [memory: string, processes: number]> = {
      api: ['${API_MEMORY:-1g}', 256],
      worker: ['${WORKER_MEMORY:-1g}', 256],
      web: ['${WEB_MEMORY:-512m}', 256],
      postgres: ['${POSTGRES_MEMORY:-1g}', 256],
      // A model runs as many threads as the machine has cores, and the server its own beside them.
      ollama: ['${OLLAMA_MEMORY:-8g}', 1024],
      mirror: ['${MIRROR_MEMORY:-256m}', 256],
      traefik: ['256m', 256],
      // They run for seconds and end.
      'db-init': ['512m', 256],
      'data-init': ['512m', 256],
    };
    for (const file of FILES) {
      const services = servicesOf(file);
      expect(services.size, file).toBeGreaterThanOrEqual(7);
      for (const [service, lines] of services) {
        const [memory, processes] = LIMITS[service] ?? [];
        expect(lines, `${file} ${service}`).toContain(`    mem_limit: ${memory}`);
        expect(lines, `${file} ${service}`).toContain(`    pids_limit: ${processes}`);
      }
    }
  });

  it('hand .env whole to the API alone, and tell every other service by name what it reads', () => {
    const TOLD: Record<string, readonly string[]> = {
      postgres: ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB'],
      'db-init': ['DATABASE_URL', 'POSTGRES_APP_PASSWORD'],
      worker: Object.keys(workerEnvSchema.shape),
      web: ['APP_URL', 'TURNSTILE_ENABLED'],
      mirror: ['MIRROR_REPO', 'MIRROR_NAME'],
      'data-init': [],
      ollama: [],
      traefik: [],
    };
    for (const file of FILES)
      for (const [service, lines] of servicesOf(file)) {
        const whole = lines.some((line) => /^ {4}env_file:/.test(line));
        expect(whole, `${file} ${service}`).toBe(service === 'api');
        if (service === 'api') continue;
        expect(toldTo(lines).sort(), `${file} ${service}`).toEqual(
          [...(TOLD[service] ?? [])].sort(),
        );
      }
  });

  it("give the password of the database's owner to the database and to db-init, and the API a blank in its place", () => {
    for (const file of FILES)
      for (const [service, lines] of servicesOf(file)) {
        const given = lines.some((line) => line.includes('${POSTGRES_PASSWORD'));
        expect(given, `${file} ${service}`).toBe(['postgres', 'db-init'].includes(service));
        if (service === 'api') expect(lines).toContain("      POSTGRES_PASSWORD: ''");
      }
  });

  it('give the worker no volume: its jobs work on the database alone', () => {
    for (const file of FILES) {
      const worker = servicesOf(file).get('worker')!;
      expect(worker.length, file).toBeGreaterThan(10);
      expect(worker.join('\n'), file).not.toMatch(/^ {4}volumes:/m);
    }
  });

  it("keep the web's resized pictures where its own user can write them", () => {
    for (const file of FILES)
      expect(servicesOf(file).get('web')!.join('\n')).toContain(
        "'/web/apps/web/.next/cache:uid=1000,gid=1000,mode=0755'",
      );
  });

  it('leave the volume of the curated data to data-init, which brings every file of data/ the image carries', () => {
    const services = servicesOf('docker-compose.prod.yml');
    // Docker would fill a new volume from the image; what is in it is for data-init to say.
    expect(services.get('api')!.join('\n')).toMatch(
      /- type: volume\n\s+source: app-data\n\s+target: \/app\/data\n\s+volume: \{ nocopy: true \}/,
    );
    const init = services.get('data-init')!.join('\n');
    // The importer's own output stays local and in the volume; the README is for people.
    const carried = readdirSync(resolve(__dirname, '../../../../data')).filter(
      (name) => name !== 'README.md' && name !== 'ingredients.generated.json',
    );
    expect(carried.length).toBeGreaterThanOrEqual(6);
    for (const name of carried)
      expect(init, name).toMatch(new RegExp(`cp -[fr] /app/data/${name.replace('.', '\\.')}\\s`));
  });
});

/** The keys and values of the shipped template, exactly as a parser of `.env` files reads them. */
function template(): Record<string, string> {
  const text = readFileSync(resolve(__dirname, '../../../../.env.example'), 'utf8');
  const entries: [string, string][] = [];
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2]!.replace(/\s+#.*$/, '').replace(/^'(.*)'$/, '$1');
    entries.push([match[1]!, value]);
  }
  return Object.fromEntries(entries);
}

describe('validateEnv', () => {
  it('accepts a generated configuration and applies the defaults', () => {
    const env = validateEnv(valid());
    expect(env).toMatchObject({
      API_PORT: 4000,
      RATE_LIMIT_MAX: 120,
      FDC_API_KEY: 'DEMO_KEY',
      SWAGGER_ENABLED: false,
      MAX_PROFILES_PER_ACCOUNT: 2,
    });
  });

  it('reads a blank optional key as not set', () => {
    const env = validateEnv(
      valid({
        REVIEWER_SESSION_SECRET: '   ',
        OPENROUTER_API_KEY: '',
        FDC_API_KEY: '',
        OLLAMA_BASE_URL: '',
        SMTP_HOST: '',
        RATE_LIMIT_MAX: '',
      }),
    );
    expect(env.REVIEWER_SESSION_SECRET).toBeUndefined();
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
    expect(env.SMTP_HOST).toBeUndefined();
    expect(env.FDC_API_KEY).toBe('DEMO_KEY');
    expect(env.OLLAMA_BASE_URL).toBe('http://localhost:11434');
    expect(env.RATE_LIMIT_MAX).toBe(120);
  });

  it('takes the key of a service without the blanks and line breaks it was copied with', () => {
    for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'FDC_API_KEY'])
      expect(validateEnv(valid({ [key]: ' sk-0123\n4567 ' })), key).toMatchObject({
        [key]: 'sk-01234567',
      });
  });

  it('takes the number of profiles an account may hold from the operator', () => {
    expect(validateEnv(valid({ MAX_PROFILES_PER_ACCOUNT: '5' })).MAX_PROFILES_PER_ACCOUNT).toBe(5);
    expect(validateEnv(valid({ MAX_PROFILES_PER_ACCOUNT: '' })).MAX_PROFILES_PER_ACCOUNT).toBe(2);
  });

  it('takes the page the Android app is downloaded from only over https, and none when it is left out', () => {
    expect(
      validateEnv(valid({ ANDROID_APP_URL: 'https://example.org/android/' })).ANDROID_APP_URL,
    ).toBe('https://example.org/android/');
    expect(validateEnv(valid({ ANDROID_APP_URL: '' })).ANDROID_APP_URL).toBeUndefined();
    // A page a download is offered from over plain http could be changed on the way.
    expect(() => validateEnv(valid({ ANDROID_APP_URL: 'http://example.org/android/' }))).toThrow(
      /ANDROID_APP_URL/,
    );
  });

  it('takes the address the footer links to for support only over https, and none when it is left out', () => {
    expect(validateEnv(valid({ SUPPORT_URL: 'https://example.org/support' })).SUPPORT_URL).toBe(
      'https://example.org/support',
    );
    expect(validateEnv(valid({ SUPPORT_URL: '' })).SUPPORT_URL).toBeUndefined();
    // A page every visitor is sent to from the footer: over plain http it could be changed on the way.
    expect(() => validateEnv(valid({ SUPPORT_URL: 'http://example.org/support' }))).toThrow(
      /SUPPORT_URL/,
    );
    expect(() => validateEnv(valid({ SUPPORT_URL: 'javascript:alert(1)' }))).toThrow(/SUPPORT_URL/);
  });

  it('times the statements of the database only when it is told from how many milliseconds one is slow', () => {
    expect(validateEnv(valid({ SLOW_QUERY_MS: '50' })).SLOW_QUERY_MS).toBe(50);
    expect(validateEnv(valid({ SLOW_QUERY_MS: '' })).SLOW_QUERY_MS).toBeUndefined();
    expect(validateEnv(valid()).SLOW_QUERY_MS).toBeUndefined();
  });

  it('takes the most a recipe repeats in a plan that names no number from the operator, and none when it is left out', () => {
    expect(
      validateEnv(valid({ DEFAULT_MAX_REPEATS_PER_RECIPE: '3' })).DEFAULT_MAX_REPEATS_PER_RECIPE,
    ).toBe(3);
    expect(
      validateEnv(valid({ DEFAULT_MAX_REPEATS_PER_RECIPE: '' })).DEFAULT_MAX_REPEATS_PER_RECIPE,
    ).toBeUndefined();
    expect(validateEnv(valid()).DEFAULT_MAX_REPEATS_PER_RECIPE).toBeUndefined();
  });

  it('still requires a required key that was left blank', () => {
    expect(() => validateEnv(valid({ DATABASE_URL: '' }))).toThrow(/DATABASE_URL/);
  });

  it.each([
    ['RATE_LIMIT_MAX', '0'],
    ['RATE_LIMIT_WINDOW', '0'],
    ['JWT_ACCESS_TTL', '-5'],
    ['JWT_REFRESH_TTL', '0'],
    ['API_PORT', '70000'],
    ['SMTP_PORT', '0'],
    // An account has at least one profile to plan for, and an instance allows no more than the contract knows.
    ['MAX_PROFILES_PER_ACCOUNT', '0'],
    ['MAX_PROFILES_PER_ACCOUNT', '21'],
    ['MAX_PROFILES_PER_ACCOUNT', '2.5'],
    // A recipe is in a plan once at least, and no more often than the longest plan has days.
    ['DEFAULT_MAX_REPEATS_PER_RECIPE', '0'],
    ['DEFAULT_MAX_REPEATS_PER_RECIPE', '29'],
    ['DEFAULT_MAX_REPEATS_PER_RECIPE', '1.5'],
    // A statement is slow from a whole millisecond on, and not from more than ten minutes.
    ['SLOW_QUERY_MS', '0'],
    ['SLOW_QUERY_MS', '600001'],
    ['SLOW_QUERY_MS', '2.5'],
  ])('refuses %s=%s', (key, value) => {
    expect(() => validateEnv(valid({ [key]: value }))).toThrow(new RegExp(key));
  });

  it.each([
    ['JWT_ACCESS_SECRET', 'change-me-access-secret-change-me-access-secret'],
    ['JWT_ACCESS_SECRET', 'short-but-random-9f2c'],
    ['AI_KEY_ENCRYPTION_SECRET', '0'.repeat(64)],
    ['DATA_ENCRYPTION_SECRET', '1'.repeat(64)],
    ['REVIEWER_SESSION_SECRET', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
  ])('refuses to start on a weak or template %s', (key, value) => {
    expect(() => validateEnv(valid({ [key]: value }))).toThrow(
      new RegExp(`not secret[\\s\\S]*${key}`),
    );
    expect(() => validateEnv(valid({ [key]: value, NODE_ENV: 'development' }))).toThrow(
      /not secret/,
    );
  });

  it.each([
    ['REVIEWER_SESSION_SECRET', 'JWT_ACCESS_SECRET'],
    ['REVIEWER_SESSION_SECRET', 'AI_KEY_ENCRYPTION_SECRET'],
    ['REVIEWER_SESSION_SECRET', 'DATA_ENCRYPTION_SECRET'],
    ['JWT_ACCESS_SECRET', 'AI_KEY_ENCRYPTION_SECRET'],
    ['JWT_ACCESS_SECRET', 'DATA_ENCRYPTION_SECRET'],
    ['AI_KEY_ENCRYPTION_SECRET', 'DATA_ENCRYPTION_SECRET'],
  ])('refuses %s with the value of %s, and names both without it', (key, other) => {
    // Long enough for either of them, so that nothing but the sharing is wrong.
    const shared = String(valid().DATA_ENCRYPTION_SECRET);
    const own = '1d7b3f90c4a86e25f7093b6cd18e4a72b05f9c3e61d8a47f2b90e5c3d761f8a4';
    const said = (() => {
      try {
        validateEnv(valid({ DATA_ENCRYPTION_SECRET: own, [key]: shared, [other]: shared }));
      } catch (err) {
        return (err as Error).message;
      }
      return '';
    })();
    expect(said).toContain(`  ${key}: must differ from ${other}.`);
    expect(said.match(/must differ/g)).toHaveLength(1);
    expect(said).not.toContain(shared);
  });

  it('lets a test run use fixed secrets', () => {
    expect(() =>
      validateEnv(valid({ NODE_ENV: 'test', AI_KEY_ENCRYPTION_SECRET: 'a1'.repeat(32) })),
    ).not.toThrow();
  });

  it('does not start in production with an admin password an account could not have', () => {
    expect(() => validateEnv(valid({ ADMIN_PASSWORD: 'elevenchars' }))).toThrow(
      /ADMIN_PASSWORD: is shorter than 12 characters/,
    );
    // The message says what to do, and not what the password is.
    try {
      validateEnv(valid({ ADMIN_PASSWORD: 'elevenchars' }));
    } catch (err) {
      expect(String((err as Error).message)).not.toContain('elevenchars');
    }
    expect(() => validateEnv(valid({ ADMIN_PASSWORD: 'twelve-chars' }))).not.toThrow();
    // An empty one keeps the panel closed, and is no problem; neither is a short one while developing.
    expect(() => validateEnv(valid({ ADMIN_PASSWORD: '' }))).not.toThrow();
    expect(() =>
      validateEnv(valid({ NODE_ENV: 'development', ADMIN_PASSWORD: 'short' })),
    ).not.toThrow();
  });

  it("does not start in production on a database password from the template, and does on a development machine's", () => {
    const at = (password: string) => `postgresql://diet_api:${password}@postgres:5432/diet_app`;
    expect(() => validateEnv(valid({ DATABASE_URL: at('diet') }))).toThrow(
      /DATABASE_URL: its password is shorter than 16 characters/,
    );
    expect(() => validateEnv(valid({ DATABASE_URL: at('') }))).toThrow(/its password is empty/);
    expect(() => validateEnv(valid({ DATABASE_URL: at('aaaaaaaaaaaaaaaaaaaa') }))).toThrow(
      /too little variety/,
    );
    // The message says what to do, and not what the password is.
    const refusal = (() => {
      try {
        validateEnv(valid({ DATABASE_URL: at('change-me-please-now') }));
      } catch (err) {
        return String((err as Error).message);
      }
      return 'started';
    })();
    expect(refusal).toContain('is a template placeholder');
    expect(refusal).toContain('POSTGRES_APP_PASSWORD');
    expect(refusal).not.toContain('change-me-please-now');
    expect(() =>
      validateEnv(valid({ NODE_ENV: 'development', DATABASE_URL: at('diet') })),
    ).not.toThrow();
  });

  it("names the setting where the database's password holds a %, as itself or as its code", () => {
    for (const password of ['Kf7wQ2%zLm9XvT4bRn8', 'Kf7wQ2%25zLm9XvT4bRn8'])
      expect(() =>
        validateEnv(
          valid({ DATABASE_URL: `postgresql://diet_api:${password}@postgres:5432/diet_app` }),
        ),
      ).toThrow(/DATABASE_URL: its password holds characters other than letters, digits/);
  });

  it('turns Swagger on outside production unless told otherwise', () => {
    expect(validateEnv(valid({ NODE_ENV: 'development' })).SWAGGER_ENABLED).toBe(true);
    expect(
      validateEnv(valid({ NODE_ENV: 'development', SWAGGER_ENABLED: 'false' })).SWAGGER_ENABLED,
    ).toBe(false);
    expect(validateEnv(valid({ SWAGGER_ENABLED: 'true' })).SWAGGER_ENABLED).toBe(true);
  });
});

describe('validateWorkerEnv', () => {
  const { DATABASE_URL } = valid();

  it('starts on the address of the database, with no other secret of the instance', () => {
    const env = validateWorkerEnv({ NODE_ENV: 'production', DATABASE_URL });

    expect(env).toEqual({
      NODE_ENV: 'production',
      DATABASE_URL,
      OPEN_FOOD_FACTS_LOOKUPS: true,
      OPEN_FOOD_FACTS_COUNTRIES: [],
      OPEN_FOOD_FACTS_URL: 'https://world.openfoodfacts.org',
      OPEN_FOOD_FACTS_EXPORT_URL:
        'https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz',
    });
  });

  it("drops what else it is handed, so that a secret of the API's in its environment is not handed out", () => {
    const env = validateWorkerEnv(valid({ ADMIN_PASSWORD: 'a-long-enough-password' }));

    expect(Object.keys(env).filter((key) => !(key in workerEnvSchema.shape))).toEqual([]);
    expect(JSON.stringify(env)).not.toContain(valid().JWT_ACCESS_SECRET);
  });

  it('reads each of its settings as the API does, a blank one as not set', () => {
    const given = {
      ...valid(),
      SLOW_QUERY_MS: '50',
      OPERATOR_CONTACT: 'operator@example.test',
      OPEN_FOOD_FACTS_LOOKUPS: 'false',
      OPEN_FOOD_FACTS_COUNTRIES: 'poland, germany',
      OPEN_FOOD_FACTS_URL: '',
      OPEN_FOOD_FACTS_EXPORT_URL: 'http://mirror.example.test/products.csv.gz',
    };

    const api = validateEnv(given);

    const worker = validateWorkerEnv(given);
    for (const key of Object.keys(workerEnvSchema.shape) as (keyof typeof worker)[])
      expect(worker[key], key).toEqual(api[key]);
    expect(worker.OPEN_FOOD_FACTS_COUNTRIES).toEqual(['poland', 'germany']);
  });

  it('is refused without an address of the database, and in production on a password from the template', () => {
    expect(() => validateWorkerEnv({ NODE_ENV: 'production' })).toThrow(
      'DATABASE_URL: is not set.',
    );
    expect(() =>
      validateWorkerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://diet_api:diet@postgres:5432/diet_app',
      }),
    ).toThrow(/DATABASE_URL: its password .* POSTGRES_APP_PASSWORD/);
  });
});

describe('the shipped .env.example', () => {
  it('does not start as it is: it carries no secret', () => {
    expect(() => validateEnv(template())).toThrow(
      /JWT_ACCESS_SECRET|AI_KEY_ENCRYPTION_SECRET|DATA_ENCRYPTION_SECRET/,
    );
    // Each of the three is named as what it is, with the way to make one.
    const refusal = (() => {
      try {
        validateEnv(template());
      } catch (err) {
        return (err as Error).message;
      }
      return '';
    })();
    for (const key of ['JWT_ACCESS_SECRET', 'AI_KEY_ENCRYPTION_SECRET', 'DATA_ENCRYPTION_SECRET']) {
      expect(refusal).toContain(
        `  ${key}: is not set. Run \`sh scripts/init-env.sh\` for a new install`,
      );
    }
    expect(refusal).not.toContain('received undefined');
  });

  it('starts once the three secrets are generated, with nothing else to fill in', () => {
    const secrets = valid();
    const env = validateEnv({
      ...template(),
      JWT_ACCESS_SECRET: secrets.JWT_ACCESS_SECRET,
      AI_KEY_ENCRYPTION_SECRET: secrets.AI_KEY_ENCRYPTION_SECRET,
      DATA_ENCRYPTION_SECRET: secrets.DATA_ENCRYPTION_SECRET,
    });
    expect(env.NODE_ENV).toBe('development');
  });

  it('names only settings the application or the Compose files read', () => {
    const known = new Set(Object.keys(envSchema.shape));
    const interpolated = new Set(Object.keys(composeDefaults()));
    expect(
      Object.keys(template()).filter((key) => !known.has(key) && !interpolated.has(key)),
    ).toEqual([]);
  });

  it('names every setting the application reads', () => {
    const inTemplate = new Set(Object.keys(template()));
    expect(Object.keys(envSchema.shape).filter((key) => !inTemplate.has(key))).toEqual([]);
  });

  it('gives each setting the value it has when it is left out, but where it says why not', () => {
    // The template's own value, and why it is not the one the application takes without it.
    const onPurpose: Record<string, string> = {
      DATABASE_URL: 'there is none to take: the address is for runs on the host',
      ADMIN_PASSWORD: 'a placeholder that keeps the panel closed until the operator sets one',
      OLLAMA_BASE_URL: "the Compose service's address, where the application's is the host's",
    };
    const fields = envSchema.shape as Record<string, z.ZodType>;
    const compose = composeDefaults();
    const differ: string[] = [];
    for (const [key, raw] of Object.entries(template())) {
      // A blank value is a setting left out, whatever its default.
      if (raw === '' || key in onPurpose) continue;
      const field = fields[key];
      if (field) {
        const given = field.safeParse(raw);
        const left = field.safeParse(undefined);
        if (!given.success || !left.success || !isDeepStrictEqual(given.data, left.data)) {
          differ.push(key);
        }
      } else if (compose[key] !== undefined && compose[key] !== raw) {
        differ.push(key);
      }
    }
    expect(differ).toEqual([]);
  });
});

describe('the data sets the food import reads', () => {
  it('are taken as a list, each of the two the importer knows', () => {
    expect(validateEnv(valid({ FDC_DATA_TYPES: 'Foundation, SR Legacy' })).FDC_DATA_TYPES).toBe(
      'Foundation,SR Legacy',
    );
    expect(validateEnv(valid()).FDC_DATA_TYPES).toBe('Foundation');
  });

  it('are refused at start-up when one is not a data set the importer knows', () => {
    expect(() => validateEnv(valid({ FDC_DATA_TYPES: 'Foundation,Branded' }))).toThrow(
      /FDC_DATA_TYPES/,
    );
  });
});

describe("who may use the operator's AI provider", () => {
  it('is the accounts the operator approved, unless the instance says otherwise, and no account is new for longer than a week', () => {
    expect(validateEnv(valid())).toMatchObject({
      AI_ADMIN_ACCESS: 'approved',
      AI_ADMIN_NEW_ACCOUNT_DAYS: 7,
      AI_ADMIN_NEW_ACCOUNTS_PERCENT: 10,
    });
    expect(validateEnv(valid({ AI_ADMIN_ACCESS: 'everyone' })).AI_ADMIN_ACCESS).toBe('everyone');
  });

  it('is refused at start-up when it is not one of the three', () => {
    expect(() => validateEnv(valid({ AI_ADMIN_ACCESS: 'all' }))).toThrow(/AI_ADMIN_ACCESS/);
    expect(() => validateEnv(valid({ AI_ADMIN_NEW_ACCOUNTS_PERCENT: '101' }))).toThrow(
      /AI_ADMIN_NEW_ACCOUNTS_PERCENT/,
    );
  });
});

describe("the endpoints of OpenRouter that may serve the instance's requests", () => {
  it('are those that do not train on the data, unless the instance says otherwise', () => {
    expect(validateEnv(valid()).AI_ADMIN_DATA_POLICY).toBe('no_training');
    expect(validateEnv(valid({ AI_ADMIN_DATA_POLICY: 'no_retention' })).AI_ADMIN_DATA_POLICY).toBe(
      'no_retention',
    );
    expect(validateEnv(valid({ AI_ADMIN_DATA_POLICY: 'any' })).AI_ADMIN_DATA_POLICY).toBe('any');
  });

  it('are refused at start-up when they are not one of the three', () => {
    expect(() => validateEnv(valid({ AI_ADMIN_DATA_POLICY: 'no-training' }))).toThrow(
      /AI_ADMIN_DATA_POLICY/,
    );
  });
});

describe('describePosture', () => {
  const env = () =>
    validateEnv(
      valid({
        APP_URL: 'https://diet.example.org',
        ADMIN_PASSWORD: 'a-real-admin-password',
        TRUST_PROXY: '1',
      }),
    );

  it('reports a sound setup without a warning', () => {
    expect(describePosture(env()).filter((line) => line.startsWith('!'))).toEqual([]);
  });

  it("states who may use the operator's AI provider and its limits when there is one", () => {
    expect(describePosture(env())).toContain('operator AI provider: none');
    expect(describePosture({ ...env(), AI_DEFAULT_PROVIDER: 'openai' })).toContain(
      'operator AI provider: openai, for the accounts approved in the admin panel, at most 40 calls per user and 1000 for the whole instance in 30 days, 100 of them for the accounts younger than 7 days together',
    );
    expect(
      describePosture({
        ...env(),
        AI_DEFAULT_PROVIDER: 'openai',
        AI_ADMIN_ACCESS: 'everyone',
        AI_ADMIN_NEW_ACCOUNT_DAYS: 0,
      }),
    ).toContain(
      'operator AI provider: openai, for every account, at most 40 calls per user and 1000 for the whole instance in 30 days',
    );
  });

  it('says which endpoints the instance lets serve its requests when the provider is OpenRouter, and warns that the choice binds it alone', () => {
    expect(describePosture({ ...env(), AI_DEFAULT_PROVIDER: 'openrouter' })).toContain(
      'operator AI provider: openrouter (only endpoints that do not train on the data), for the accounts approved in the admin panel, at most 40 calls per user and 1000 for the whole instance in 30 days, 100 of them for the accounts younger than 7 days together',
    );
    expect(
      describePosture({
        ...env(),
        AI_DEFAULT_PROVIDER: 'openrouter',
        AI_ADMIN_DATA_POLICY: 'no_retention',
      }).find((line) => line.startsWith('operator AI provider')),
    ).toMatch(/^operator AI provider: openrouter \(only endpoints that keep no data\),/);
    // The default binds no other provider, and says nothing; a choice made for another one is a mistake.
    expect(
      describePosture({ ...env(), AI_DEFAULT_PROVIDER: 'openai' }).filter((line) =>
        line.startsWith('!'),
      ),
    ).toEqual([]);
    expect(
      describePosture({
        ...env(),
        AI_DEFAULT_PROVIDER: 'anthropic',
        AI_ADMIN_DATA_POLICY: 'no_retention',
      }).filter((line) => line.startsWith('!')),
    ).toEqual([
      '! operator AI provider: AI_ADMIN_DATA_POLICY=no_retention binds OpenRouter alone, and the provider is anthropic',
    ]);
  });

  it('warns that a confirmed address lets every account in where there is no mail to confirm it with', () => {
    const confirmed = {
      ...env(),
      AI_DEFAULT_PROVIDER: 'openai' as const,
      AI_ADMIN_ACCESS: 'confirmed' as const,
    };

    expect(describePosture(confirmed).filter((line) => line.startsWith('!'))).toEqual([
      '! operator AI provider: AI_ADMIN_ACCESS=confirmed without mail lets every account in, since an address counts as confirmed at sign-up',
    ]);
    expect(
      describePosture({
        ...confirmed,
        SMTP_HOST: 'mail.example.org',
        SMTP_REQUIRE_TLS: true,
      }).filter((line) => line.startsWith('!')),
    ).toEqual([]);
  });

  it('warns about a public origin that is not https and about Swagger in production', () => {
    const lines = describePosture({
      ...env(),
      APP_URL: 'http://192.0.2.10:3000',
      SWAGGER_ENABLED: true,
    });
    expect(lines.filter((line) => line.startsWith('!'))).toHaveLength(2);
  });

  it('warns about an admin password that is short, without repeating it or its length', () => {
    const lines = describePosture({ ...env(), ADMIN_PASSWORD: 'diet2026' });

    expect(lines.filter((line) => line.startsWith('!'))).toEqual([
      '! admin panel: enabled with a password shorter than 16 characters; it guards the AI keys and the catalogue',
    ]);
    expect(lines.join('\n')).not.toContain('diet2026');
    expect(lines.join('\n')).not.toMatch(/\b8 characters/);
  });

  it("warns while the switch that removes the administrator's second factor is left on", () => {
    expect(env().ADMIN_SECOND_FACTOR_RESET).toBe(false);

    const lines = describePosture({ ...env(), ADMIN_SECOND_FACTOR_RESET: true });

    expect(lines.filter((line) => line.startsWith('!'))).toEqual([
      '! admin panel: the second factor is removed at every start and none can be set up (ADMIN_SECOND_FACTOR_RESET=true); switch it off once the panel is open again',
    ]);
  });

  it('says nothing about an admin password of the advised length', () => {
    const lines = describePosture({ ...env(), ADMIN_PASSWORD: 'a'.repeat(16) });

    expect(lines.filter((line) => line.startsWith('!'))).toEqual([]);
    expect(lines).toContain('admin panel: enabled');
  });

  it("says whose word is taken for a client's address", () => {
    expect(describePosture(env()).at(-1)).toBe(
      'client address: from X-Forwarded-For, written by 1 trusted proxy',
    );
    expect(
      describePosture({ ...env(), APP_URL: 'http://192.0.2.10:3000', TRUST_PROXY: undefined }).at(
        -1,
      ),
    ).toMatch(/^client address: that of the connection/);
  });

  it('warns when the public origin is https, which only a proxy can serve, and no proxy is believed', () => {
    const lines = describePosture({ ...env(), TRUST_PROXY: undefined });

    expect(lines.filter((line) => line.startsWith('!'))).toEqual([
      '! client address: that of the proxy for every visitor alike. The public origin is https, so a proxy stands in front, and TRUST_PROXY is off: limits by address cannot tell visitors apart until it is set',
    ]);
  });
});

describe('TRUST_PROXY in the environment', () => {
  it('is refused with a reason when it is not a number of proxies or their addresses', () => {
    expect(() => validateEnv(valid({ TRUST_PROXY: 'true' }))).toThrow(
      /TRUST_PROXY: "true" would believe/,
    );
    expect(() => validateEnv(valid({ TRUST_PROXY: 'traefik' }))).toThrow(
      /TRUST_PROXY: "traefik" is neither/,
    );
  });

  it('is accepted as a number, as a list, and left out', () => {
    expect(validateEnv(valid({ TRUST_PROXY: '1' })).TRUST_PROXY).toBe('1');
    expect(validateEnv(valid({ TRUST_PROXY: '10.0.0.0/8, loopback' })).TRUST_PROXY).toBe(
      '10.0.0.0/8, loopback',
    );
    expect(validateEnv(valid({})).TRUST_PROXY).toBeUndefined();
  });
});

describe('the environment reference', () => {
  it('describes every setting of the template, and none it does not have', () => {
    // Read by the web build, not from the environment of the running instance.
    const builtIn = new Set(['NEXT_PUBLIC_API_URL']);
    const reference = readFileSync(
      resolve(__dirname, '../../../../docs/ops/env-reference.md'),
      'utf8',
    );
    const described = new Set<string>();
    for (const line of reference.split('\n')) {
      const firstCell = /^\| ([^|]+)\|/.exec(line)?.[1] ?? '';
      for (const [, name] of firstCell.matchAll(/`([A-Z][A-Z0-9_]+)`/g)) described.add(name!);
    }
    const inTemplate = Object.keys(template());
    expect(inTemplate.filter((key) => !described.has(key))).toEqual([]);
    expect([...described].filter((key) => !inTemplate.includes(key) && !builtIn.has(key))).toEqual(
      [],
    );
  });
});
