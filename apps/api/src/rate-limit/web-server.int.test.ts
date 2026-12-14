// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { BadRequestException } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service.js';
import { resetDatabase } from '../testing/database.js';
import { aUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { WebServer } from './web-server.js';

/**
 * With no reverse proxy the operator vouches for (`TRUST_PROXY` empty), the bundled web server says whose
 * connection it accepted, and the limits count that client. The tests' requests come from the loopback, which the
 * web server's name is made to resolve to where a test says so.
 */
describe('rate limits by the address the web server accepted the connection from', () => {
  let t: TestApp;
  let web: WebServer;
  let sequence = 0;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    web = t.app.get(WebServer);
  });

  afterEach(async () => {
    web.resolve = async () => [];
    await web.refresh();
  });

  afterAll(async () => {
    await t.close();
  });

  /** The web server is the loopback, where the tests' requests come from. */
  const theWebServerIsHere = async () => {
    web.resolve = async () => ['127.0.0.1', '::1'];
    await web.refresh();
  };
  const login = (from: string, email: string, password: string) =>
    t.http().post('/api/auth/login').set('X-Client-Address', from).send({ email, password });
  const register = (from: string) =>
    t
      .http()
      .post('/api/auth/register')
      .set('X-Client-Address', from)
      .send({
        email: `visitor-${(sequence += 1)}-${Date.now().toString(36)}@example.test`,
        password: 'Integration-Passw0rd',
        displayName: 'Visitor',
      });

  it("keeps one client's wrong passwords from holding up the owner at another address", async () => {
    await theWebServerIsHere();
    const owner = await aUser(t);
    for (let i = 0; i < 10; i += 1)
      expect((await login('203.0.113.201', owner.email, 'not-the-password')).status).toBe(401);

    expect((await login('203.0.113.201', owner.email, owner.password)).status).toBe(429);
    expect((await login('203.0.113.202', owner.email, owner.password)).status).toBe(200);
  });

  it('counts the accounts each client opens', async () => {
    await theWebServerIsHere();
    for (let i = 0; i < 3; i += 1) expect((await register('203.0.113.211')).status).toBe(201);

    const fourth = await register('203.0.113.211');
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toBe('TOO_MANY_SIGN_UPS');
    expect((await register('203.0.113.212')).status).toBe(201);
  });

  it('counts a sign-up refused for an address that has an account, and gives back the place of one refused for anything else', async () => {
    await theWebServerIsHere();
    const owner = await aUser(t);
    const named = (email: string) =>
      t
        .http()
        .post('/api/auth/register')
        .set('X-Client-Address', '203.0.113.213')
        .send({ email, password: 'Integration-Passw0rd', displayName: 'Visitor' });
    const refusedForAnythingElse = vi
      .spyOn(t.app.get(AuthService), 'register')
      .mockRejectedValue(
        new BadRequestException({ error: 'TURNSTILE_FAILED', message: 'Check failed.' }),
      );
    for (let i = 0; i < 5; i += 1) expect((await register('203.0.113.213')).status).toBe(400);
    refusedForAnythingElse.mockRestore();

    for (let i = 0; i < 3; i += 1) expect((await named(owner.email)).status).toBe(409);
    const fourth = await named('a-new-address@example.test');
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toBe('TOO_MANY_SIGN_UPS');
  });

  it("keeps a stranger's asks for a reset from holding up the owner's at another address", async () => {
    await theWebServerIsHere();
    const owner = await aUser(t);
    const reset = (from: string) =>
      t
        .http()
        .post('/api/auth/password-reset/request')
        .set('X-Client-Address', from)
        .send({ email: owner.email });
    for (let i = 0; i < 5; i += 1) expect((await reset('203.0.113.214')).status).toBe(202);

    expect((await reset('203.0.113.214')).status).toBe(429);
    expect((await reset('203.0.113.215')).status).toBe(202);
  });

  it('takes no word for a shared address: behind a proxy, or on the loopback, every visitor has the gateway’s', async () => {
    await theWebServerIsHere();
    // The address a loopback port of the Compose network, or a proxy on the host, gives every connection: sign-ups
    // are not counted by it, as without the web server's word, or the fourth visitor of the day would be refused.
    for (let i = 0; i < 4; i += 1) expect((await register('172.19.0.1')).status).toBe(201);
  });

  it('counts a request whose header holds no address as its connection', async () => {
    await theWebServerIsHere();
    const owner = await aUser(t);
    for (let i = 0; i < 10; i += 1)
      expect((await login('not-an-address', owner.email, 'not-the-password')).status).toBe(401);

    expect((await login('203.0.113.0/24', owner.email, owner.password)).status).toBe(429);
  });

  it('believes the header from nobody but the web server: anyone else is counted as their connection', async () => {
    // The web server's name resolves elsewhere: the header the tests write is anybody's.
    web.resolve = async () => ['198.51.100.9'];
    await web.refresh();
    const owner = await aUser(t);
    for (let i = 0; i < 10; i += 1)
      expect((await login('203.0.113.221', owner.email, 'not-the-password')).status).toBe(401);

    // Another address written in the header changes nothing: it is the same connection.
    expect((await login('203.0.113.222', owner.email, owner.password)).status).toBe(429);
  });
});
