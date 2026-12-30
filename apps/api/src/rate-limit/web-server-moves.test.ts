// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebServer } from './web-server.js';

describe('the bundled web server, found by its name', () => {
  let web: WebServer;
  const resolve = vi.fn<() => Promise<string[]>>();

  beforeEach(() => {
    vi.useFakeTimers();
    resolve.mockReset().mockResolvedValue(['172.19.0.7', '::ffff:172.19.0.8']);
    web = new WebServer();
    web.resolve = resolve;
  });

  afterEach(() => {
    web.onModuleDestroy();
    vi.useRealTimers();
  });

  it('is known by every address its name has, written either way, and by no other', async () => {
    await web.onModuleInit();

    for (const address of ['172.19.0.7', '::ffff:172.19.0.7', '172.19.0.8'])
      expect(web.isPeer(address)).toBe(true);
    for (const address of ['172.19.0.9', undefined, '', 'web'])
      expect(web.isPeer(address)).toBe(false);
  });

  it('is found again where it comes back under another address, once a connection comes from there', async () => {
    await web.onModuleInit();
    resolve.mockResolvedValue(['172.19.0.12']);

    // Asked at once, the name was looked up only now: it is not looked up for every stranger.
    expect(web.isPeer('172.19.0.12')).toBe(false);
    expect(resolve).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(6_000);
    // A connection that is gone has no address, and nothing to look up.
    expect(web.isPeer(undefined)).toBe(false);
    expect(resolve).toHaveBeenCalledOnce();
    expect(web.isPeer('172.19.0.12')).toBe(false);
    await vi.advanceTimersByTimeAsync(0);

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(web.isPeer('172.19.0.12')).toBe(true);
    // The address it had is anybody's now.
    expect(web.isPeer('172.19.0.7')).toBe(false);
  });

  it('is looked up every half a minute, until the application ends', async () => {
    await web.onModuleInit();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(resolve).toHaveBeenCalledTimes(3);

    web.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('is nobody where its name has no address, not who it was before', async () => {
    await web.onModuleInit();
    resolve.mockRejectedValue(new Error('ENOTFOUND'));

    await web.refresh();

    expect(web.isPeer('172.19.0.7')).toBe(false);
  });
});
