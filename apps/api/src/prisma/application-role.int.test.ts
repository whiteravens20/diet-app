// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from '../testing/database.js';
import { grantTheApplicationRole, passwordProblem } from './application-role.js';

/** A role of the tests' own: roles belong to the whole server, and the server may be anybody's. */
const ROLE = 'diet_api_test';
const PASSWORD = 'a7c19e2f5b80d4361e9fa2c7b5d0e83f';

const asRole = (password: string): PrismaClient => {
  const url = new URL(testDatabaseUrl());
  url.username = ROLE;
  url.password = password;
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
};

describe('the role the API and the worker connect as', () => {
  let owner: PrismaClient;
  let app: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl() }) });
    // Made once, then made again with another password, as every start of `db-init` does.
    await grantTheApplicationRole(owner, ROLE, 'an-earlier-password-0123456789');
    await grantTheApplicationRole(owner, ROLE, PASSWORD);
    app = asRole(PASSWORD);
  });

  afterAll(async () => {
    await app.$disconnect();
    await owner.$disconnect();
  });

  it('reads, adds, changes and removes the rows of the tables, and makes the temporary table an import works in', async () => {
    const code = `role-test-${Date.now()}`;
    await app.productCodeUnknown.create({ data: { code } });
    await app.productCodeUnknown.update({ where: { code }, data: { askedAt: new Date(0) } });
    expect(await app.productCodeUnknown.count({ where: { code } })).toBe(1);
    await app.productCodeUnknown.delete({ where: { code } });

    await app.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE role_test (x int) ON COMMIT DROP');
      await tx.$executeRawUnsafe('INSERT INTO role_test VALUES (1)');
    });
  });

  it('does nothing else: no program, no file of the server, no table made, changed or dropped, no record of the migrations', async () => {
    const tried = [
      "COPY (SELECT 1) TO PROGRAM 'id'",
      "SELECT pg_read_file('/etc/hostname')",
      'CREATE TABLE "Planted" (x int)',
      "CREATE FUNCTION planted() RETURNS int LANGUAGE sql AS 'SELECT 1'",
      'ALTER TABLE "ProductCodeUnknown" ADD COLUMN planted int',
      'DROP TABLE "ProductCodeUnknown"',
      'TRUNCATE "ProductCodeUnknown"',
      'SELECT count(*) FROM "_prisma_migrations"',
      'DELETE FROM "_prisma_migrations"',
      `ALTER ROLE ${ROLE} SUPERUSER`,
      'CREATE ROLE planted',
    ];
    // Each in a transaction that is taken back whatever happens: a statement the role should have been refused
    // leaves the tests' database as it was, and fails the test.
    const allowed: string[] = [];
    for (const statement of tried) {
      const outcome = await app
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(statement);
          throw new Error('allowed');
        })
        .catch((err: unknown) => ((err as Error).message === 'allowed' ? 'allowed' : 'refused'));
      if (outcome === 'allowed') allowed.push(statement);
    }
    // A database is not made inside a transaction: tried on its own, and removed should it have been made.
    const madeADatabase = await app.$executeRawUnsafe('CREATE DATABASE planted').then(
      () => true,
      () => false,
    );
    if (madeADatabase) await owner.$executeRawUnsafe('DROP DATABASE planted');

    expect(allowed).toEqual([]);
    expect(madeADatabase).toBe(false);
  });

  it('signs in with the last password it was given, and not with the one before', async () => {
    const before = asRole('an-earlier-password-0123456789');
    await expect(before.$queryRawUnsafe('SELECT 1')).rejects.toThrow();
    await before.$disconnect();
  });

  it('is refused a password that is empty, short, a placeholder, or not fit for an address', () => {
    expect(passwordProblem('')).toBe('is empty');
    expect(passwordProblem('diet')).toBe('is shorter than 16 characters');
    expect(passwordProblem('change-me-please-1234')).toBe('is a template placeholder');
    expect(passwordProblem('aaaaaaaaaaaaaaaaaaaa')).toMatch(/variety/);
    expect(passwordProblem('p@ss/word:with#marks1234')).toMatch(/address/);
    expect(passwordProblem(PASSWORD)).toBeNull();
  });
});
