// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the Compose service `db-init` runs before the API and the worker start:
 * the migrations, as the database's owner, and then the role the API and the
 * worker connect as (`grantTheApplicationRole`). It stops at the first thing
 * that is wrong, with a sentence that says what to do; the API and the worker
 * start only once it has ended well.
 *
 * `DATABASE_URL`: the owner's address. `POSTGRES_APP_PASSWORD`: the password
 * of the application's role.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  APPLICATION_ROLE,
  grantTheApplicationRole,
  passwordProblem,
  signInOf,
} from './prisma/application-role.js';

const HOW =
  'A new install: run `sh scripts/init-env.sh`. An install that exists: docs/ops/deployment.md, "The database\'s roles".';

function fail(message: string): never {
  console.error(`db-init: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- runs before the application and its validated configuration, and reads these two alone.
  const { DATABASE_URL: address, POSTGRES_APP_PASSWORD: appPassword = '' } = process.env;
  if (!address) fail('DATABASE_URL is not set.');
  const owner = signInOf(address);
  if (!owner)
    fail(
      'DATABASE_URL is no address of a database: postgresql://name:password@host:5432/database.',
    );

  const problems: string[] = [];
  const ownerProblem = passwordProblem(owner.password);
  if (ownerProblem) problems.push(`  POSTGRES_PASSWORD, the database owner's: ${ownerProblem}.`);
  const appProblem = passwordProblem(appPassword);
  if (appProblem) problems.push(`  POSTGRES_APP_PASSWORD, the application's: ${appProblem}.`);
  if (owner.username === APPLICATION_ROLE)
    problems.push(
      `  POSTGRES_USER: "${APPLICATION_ROLE}" is the application's role; the owner needs another name.`,
    );
  if (problems.length > 0) fail(`the database was left as it is:\n${problems.join('\n')}\n${HOW}`);

  const prismaCli = createRequire(__filename).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { stdio: 'inherit' });

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: address }) });
  try {
    await grantTheApplicationRole(prisma, APPLICATION_ROLE, appPassword);
  } finally {
    await prisma.$disconnect();
  }
  console.log(
    `db-init: the role ${APPLICATION_ROLE} may read and write the rows of the application's tables, and nothing else.`,
  );
}

main().catch((err: unknown) => fail((err as Error).message));
