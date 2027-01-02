// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * A change that is asked for twice and made once. The browser sends a request again by itself when its connection
 * breaks without an answer, and a reader presses again when the page says that nothing answered. The server tells such
 * a request from a new one by its key (`Idempotency-Key`), which is the page's to give.
 */
import type { AuthResponse } from '@diet-app/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiClient, ApiClientError, wasAnswered } from './http';

const answered = (status = 200, body: unknown = {}): Response =>
  new Response(JSON.stringify(body), { status });
const REFUSED = (): Response => answered(409, { error: 'PANTRY_FULL', message: 'Full.' });
const NOBODY = new TypeError('Failed to fetch');
/** Four random numbers of 32 bits. */
const KEY = /^\d+(-\d+){3}$/;

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** The keys the requests went out under, in order; null where one had none. */
const keys = (): (string | null)[] =>
  fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get('idempotency-key'));
let apiClient: typeof import('./http').apiClient;
let api: ApiClient;
/** A glass of water, asked for as the page asks: what comes of it is not the test's concern. */
const drink = (ml = 250, client = api) => client.post('/water', { ml }).catch(() => undefined);

beforeEach(async () => {
  fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(answered()));
  vi.stubGlobal('fetch', fetchMock);
  // A page that was just loaded: what nothing answered is in its memory.
  vi.resetModules();
  ({ apiClient } = await import('./http'));
  api = apiClient('');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a change', () => {
  it('goes out under a key nobody can guess, each under its own', async () => {
    await drink();
    await drink();
    await api.put('/a', {});
    await api.patch('/b', {});
    await api.delete('/c');

    expect(new Set(keys()).size).toBe(5);
    for (const key of keys()) expect(key).toMatch(KEY);
  });

  it('has one on a page without TLS as well, where a browser makes no UUID', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });

    await drink();

    expect(keys()[0]).toMatch(KEY);
  });

  it('is the same change when nothing answered it and the reader presses again', async () => {
    fetchMock.mockRejectedValueOnce(NOBODY).mockRejectedValueOnce(NOBODY);

    await drink();
    await drink();
    await drink();

    expect(new Set(keys()).size).toBe(1);
  });

  it('is another one after the first was answered, a refusal among the answers', async () => {
    fetchMock.mockRejectedValueOnce(NOBODY).mockResolvedValueOnce(REFUSED());

    await drink();
    await drink();
    await drink();

    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('is the same change when a proxy gave up waiting for the API, which may be at work still', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('<html>Gateway Time-out</html>', { status: 504 }))
      .mockResolvedValueOnce(new Response('Internal Server Error', { status: 500 }));

    await drink();
    await drink();
    await drink();

    expect(new Set(keys()).size).toBe(1);
  });

  it('is the same change when its answer broke off on the way, and is told as one that nothing answered', async () => {
    const brokenOff = new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('{"id":"plan'));
          stream.error(NOBODY);
        },
      }),
    );
    fetchMock.mockResolvedValueOnce(brokenOff);

    const first = await api.post('/meal-plans', {}).catch((error: unknown) => error);
    await api.post('/meal-plans', {});

    expect(first).toMatchObject({ status: 0, code: 'NETWORK' });
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('is a new one when it is asked for again two minutes later: a second glass, not the first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    fetchMock.mockRejectedValueOnce(NOBODY).mockRejectedValueOnce(NOBODY);

    await drink();
    vi.advanceTimersByTime(119_000);
    await drink();
    vi.advanceTimersByTime(121_000);
    await drink();

    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('is a new one once another change was answered: set, taken away and set again, a tick is set', async () => {
    fetchMock.mockRejectedValueOnce(NOBODY);
    const tick = (checked: boolean) =>
      api.patch('/shopping-lists/l/items/i', { checked }).catch(() => undefined);

    await tick(true);
    await tick(false);
    await tick(true);

    expect(new Set(keys()).size).toBe(3);
  });

  it.each<[string, (ask: ApiClient) => Promise<unknown>, (ask: ApiClient) => Promise<unknown>]>([
    [
      'a glass that was taken back',
      (ask) => ask.post('/water', { ml: 250 }),
      (ask) => ask.delete('/water/w'),
    ],
    [
      'a recipe whose mark was taken away',
      (ask) => ask.post('/favorites', { recipeId: 'r' }),
      (ask) => ask.delete('/favorites/p/r'),
    ],
    [
      'something put into a pantry that was cleared',
      (ask) => ask.post('/inventory', { quantity: 500 }),
      (ask) => ask.delete('/inventory?profileId=p'),
    ],
  ])('is a new one for %s in between', async (_what, change, undo) => {
    fetchMock.mockRejectedValueOnce(NOBODY);

    await change(api).catch(() => undefined);
    await undo(api);
    await change(api);

    expect(new Set(keys()).size).toBe(3);
  });

  it.each<[string, (ask: ApiClient) => Promise<unknown>]>([
    ['something was only read', (ask) => ask.get('/profiles')],
    ['a form worked its figures out', (ask) => ask.post('/profiles/calories', { weightKg: 70 })],
    ['a notification was read', (ask) => ask.post('/notifications/n/read')],
    ['the administrator changed something', () => apiClient('/admin').post('/profiles')],
  ])('is still the same one after %s', async (_what, meanwhile) => {
    fetchMock.mockRejectedValueOnce(NOBODY);
    const create = () => api.post('/profiles', { name: 'Me' });

    await create().catch(() => undefined);
    await meanwhile(api);
    await create();

    expect(keys()[2]).toBe(keys()[0]);
  });

  it('is asked anew once it was answered where it only reads: another offer, not the first again', async () => {
    fetchMock.mockRejectedValueOnce(NOBODY);
    const offer = () =>
      api.post('/meal-plans/ai-swap-meal/preview', { mealId: 'm' }).catch(() => undefined);

    await offer();
    await offer();
    await offer();

    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('keeps its key through a renewed session', async () => {
    fetchMock
      .mockRejectedValueOnce(NOBODY)
      .mockResolvedValueOnce(answered(401, { error: 'INVALID_ACCESS_TOKEN' }));
    const signedIn = apiClient('', { renewed: () => Promise.resolve(true) });

    await drink(250, signedIn);
    await drink(250, signedIn);

    expect(keys()).toHaveLength(3);
    expect(new Set(keys()).size).toBe(1);
  });

  it.each([
    ['another amount', () => drink(330)],
    ['another thing', () => api.post('/weights', { ml: 250 }).catch(() => undefined)],
    ['another way', () => api.put('/water', { ml: 250 })],
    ['another part of the API', () => drink(250, apiClient('/admin'))],
  ])('is not the one nothing answered when it asks for %s', async (_what, ask) => {
    fetchMock.mockRejectedValueOnce(NOBODY);

    await drink();
    await ask();

    expect(keys()[1]).not.toBe(keys()[0]);
  });
});

it('leaves a request that changes nothing without a key', async () => {
  await api.get('/water');
  await api.download('/export');

  expect(keys()).toEqual([null, null]);
});

it.each([
  ['the API refused it', new ApiClientError(409, 'PANTRY_FULL', 'Full.'), true],
  ['the API was busy', new ApiClientError(503, 'SERVER_BUSY', 'Busy.'), true],
  ['nothing answered', new ApiClientError(0, 'NETWORK', 'Nothing.'), false],
  ['a proxy waited no longer', new ApiClientError(504, 'ERROR', 'Gateway Time-out'), false],
  ['the page itself failed', new TypeError('x is undefined'), true],
])('tells a request that was answered from one that was not: %s', (_what, error, answered) => {
  expect(wasAnswered(error)).toBe(answered);
});

describe('a refresh of the session', () => {
  const ANSWER = {
    user: { id: 'u' },
    tokens: { accessToken: 'next', expiresIn: 900, refreshExpiresIn: 900 },
    sessionId: 's',
  } as unknown as AuthResponse;
  /** The session as a page that was just loaded has it. */
  const aPage = async () => {
    vi.resetModules();
    document.cookie = 'diet_session=1; Path=/';
    const { session } = await import('./session');
    session.leave = vi.fn();
    return session;
  };

  it('goes out under the key of the one that nothing answered, from a page loaded again too', async () => {
    fetchMock.mockRejectedValueOnce(NOBODY).mockRejectedValueOnce(NOBODY);
    fetchMock.mockImplementation(() => Promise.resolve(answered(200, ANSWER)));

    const first = await aPage();
    expect(await first.refresh()).toBe(false);
    expect(await first.refresh()).toBe(false);
    const again = await aPage();
    expect(await again.refresh()).toBe(true);

    expect(new Set(keys())).toEqual(new Set([expect.stringMatching(KEY)]));
    await again.refresh();
    expect(keys()[3]).not.toBe(keys()[2]);
  });

  it('is asked for all the same in a browser that refuses its storage', async () => {
    const refused = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    fetchMock.mockImplementation(() => Promise.resolve(answered(200, ANSWER)));

    expect(await (await aPage()).refresh()).toBe(true);

    expect(keys()[0]).toMatch(KEY);
    refused.mockRestore();
  });

  it('takes its key along when the session ends, and leaves none to the next person', async () => {
    fetchMock.mockRejectedValue(NOBODY);
    const session = await aPage();
    session.load = vi.fn();
    await session.refresh();
    expect(localStorage.length).toBe(1);

    await session.signOut();

    expect(localStorage.length).toBe(0);
  });
});
