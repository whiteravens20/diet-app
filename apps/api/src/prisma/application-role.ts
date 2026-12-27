// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { PrismaClient } from '@prisma/client';

/** The role the API and the worker connect to the database as. */
export const APPLICATION_ROLE = 'diet_api';

/**
 * Why a password of the database will not do, or null. It goes into the
 * address of the database as it is, so it is letters, digits and `. _ ~ -`
 * alone; and it keeps out whoever else sits on the network of the database,
 * so it is long and random. `scripts/init-env.sh` writes 64 hex characters.
 */
export function passwordProblem(password: string): string | null {
  if (password === '') return 'is empty';
  if (encodeURIComponent(password) !== password)
    return 'holds characters other than letters, digits and . _ ~ -, which the address of the database cannot hold as they are';
  if (password.length < 16) return 'is shorter than 16 characters';
  if (/change[-_ ]?me/i.test(password)) return 'is a template placeholder';
  if (new Set(password).size < 8) return 'has too little variety to be a random value';
  return null;
}

/** A part of an address with its codes read; as it stands where a "%" of it begins no code. */
function codesRead(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * The name and the password an address of the database signs in with, or null where it is no address. Compose puts
 * both into the address as they are written, so a "/", "?" or "#" in the password ends the address there, and it
 * reads as none or as one without a password: they are then what stands before the last "@". What is wrong with such
 * a password is `passwordProblem`'s to say, by the setting it comes from.
 */
export function signInOf(address: string): { username: string; password: string } | null {
  const read = URL.canParse(address) ? new URL(address) : null;
  if (read?.username)
    return { username: codesRead(read.username), password: codesRead(read.password) };
  const from = address.indexOf('://') + '://'.length;
  const to = address.lastIndexOf('@');
  if (from < '://'.length || to < from) return read && { username: '', password: '' };
  const [username = '', ...password] = address.slice(from, to).split(':');
  return { username, password: password.join(':') };
}

/**
 * Give the API and the worker a role of their own on the database: it may
 * read, add, change and remove the rows of the application's tables, make
 * the temporary tables an import works in, and nothing else. It is no
 * superuser and owns nothing, so a query somebody made it run could not run a
 * program on the database's server (`COPY … TO PROGRAM`), read the server's
 * files, make, change or drop a table, or touch the record of the migrations.
 * The migrations keep the owner.
 *
 * The owner runs this (the Compose service `db-init`) after the migrations,
 * on every start: it makes the role, sets its password from the environment,
 * and grants it the tables migrations added since. The password reaches the
 * server as a value of the transaction, never in the text of a statement.
 */
export async function grantTheApplicationRole(
  prisma: PrismaClient,
  role: string,
  password: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('diet.role_name', ${role}, true), set_config('diet.role_password', ${password}, true)`;
    await tx.$executeRawUnsafe(`
      DO $$
      DECLARE
        app_role text := current_setting('diet.role_name');
      BEGIN
        IF app_role = current_user THEN
          RAISE EXCEPTION 'The application''s role cannot be the owner of the database (%).', app_role;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = app_role) THEN
          EXECUTE format('CREATE ROLE %I', app_role);
        END IF;
        EXECUTE format(
          'ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
          app_role, current_setting('diet.role_password'));
        EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO %I', current_database(), app_role);
        -- Nobody but the owner makes anything in the schema, whatever an older install allowed.
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app_role);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', app_role);
        EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', app_role);
        EXECUTE format('REVOKE ALL ON TABLE public._prisma_migrations FROM %I', app_role);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', app_role);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', app_role);
      END $$`);
  });
}
