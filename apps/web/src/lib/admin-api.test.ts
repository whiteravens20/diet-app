// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveJsonFile } from './admin-api';

describe('saving a file the page already holds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hands the browser the content as JSON under the name given, and asks no server', async () => {
    const made: Blob[] = [];
    const clicked: { name: string; href: string }[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => (made.push(blob), 'blob:a-file'),
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ name: this.download, href: this.href });
    });
    const asked = vi.spyOn(globalThis, 'fetch');

    saveJsonFile('bundle-2026-10-11.json', [{ slug: 'oat-bowl', title: { pl: 'Owsianka' } }]);

    expect(clicked).toEqual([{ name: 'bundle-2026-10-11.json', href: 'blob:a-file' }]);
    expect(made[0]!.type).toBe('application/json');
    expect(JSON.parse(await made[0]!.text())).toEqual([
      { slug: 'oat-bowl', title: { pl: 'Owsianka' } },
    ]);
    expect(await made[0]!.text()).toContain('\n  {');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a-file');
    // The link does not stay in the page.
    expect(document.querySelector('a[download]')).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("the administrator's requests", () => {
  const answered = (status: number, body?: unknown): Response =>
    status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body ?? {}), {
          status,
          headers: { 'content-type': 'application/json' },
        });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  /** The client as a page that was just loaded has it. */
  async function aPage() {
    vi.resetModules();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { adminApi } = await import('./admin-api');
    const { ApiClientError } = await import('./http');
    return { adminApi, ApiClientError, fetchMock };
  }

  it('give the user and the password once, at sign-in, and keep neither', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockResolvedValue(answered(204));

    await adminApi.signIn('admin', 'a-long-admin-password');

    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('/api/admin/session');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      body: JSON.stringify({ user: 'admin', password: 'a-long-admin-password' }),
    });
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('a-long-admin-password');
    expect(JSON.stringify({ ...localStorage })).not.toContain('a-long-admin-password');
  });

  it('carry the session as a cookie and no password: nothing is added to a request', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockImplementation(() => Promise.resolve(answered(200, { counts: {} })));

    await adminApi.stats();

    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect(init.credentials).toBe('same-origin');
  });

  it('remove the user and password an earlier version kept for the life of the tab', async () => {
    sessionStorage.setItem('diet-app.admin-basic', btoa('admin:a-long-admin-password'));

    await aPage();

    expect(sessionStorage.getItem('diet-app.admin-basic')).toBeNull();
  });

  it('say when the session has ended, by its code', async () => {
    const { adminApi, ApiClientError, fetchMock } = await aPage();
    fetchMock.mockResolvedValue(
      answered(401, {
        error: 'INVALID_ADMIN_SESSION',
        message: 'The admin session is invalid or has ended.',
      }),
    );

    const refused = await adminApi.stats().catch((err: unknown) => err);

    expect(refused).toBeInstanceOf(ApiClientError);
    expect(refused).toMatchObject({ status: 401, code: 'INVALID_ADMIN_SESSION' });
  });

  it('give the code of the second step with the password, where there is one to give', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockImplementation(() => Promise.resolve(answered(204)));

    await adminApi.signIn('admin', 'a-long-admin-password', '123456');
    await adminApi.signIn('admin', 'a-long-admin-password', '');

    expect(
      fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string)),
    ).toEqual([
      { user: 'admin', password: 'a-long-admin-password', code: '123456' },
      { user: 'admin', password: 'a-long-admin-password' },
    ]);
  });

  it('set the second step up and take it away, for the administrator and for an account', async () => {
    const { adminApi, fetchMock } = await aPage();
    const setup = { secret: 'KEY', uri: 'otpauth://totp/x', enrolment: 'sealed', expiresIn: 900 };
    fetchMock
      .mockResolvedValueOnce(answered(200, setup))
      .mockImplementation(() => Promise.resolve(answered(204)));

    expect(await adminApi.proposeSecondFactor('a-long-admin-password')).toEqual(setup);
    await adminApi.beginSecondFactor('sealed', '123456');
    await adminApi.endSecondFactor('a-long-admin-password', '654321');
    await adminApi.removeAccountSecondFactor('holder@example.test');

    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        `${(init as RequestInit).method} ${url as string}`,
        JSON.parse((init as RequestInit).body as string),
      ]),
    ).toEqual([
      ['POST /api/admin/session/second-factor/setup', { password: 'a-long-admin-password' }],
      ['POST /api/admin/session/second-factor', { enrolment: 'sealed', code: '123456' }],
      [
        'DELETE /api/admin/session/second-factor',
        { password: 'a-long-admin-password', code: '654321' },
      ],
      ['DELETE /api/admin/accounts/second-factor', { email: 'holder@example.test' }],
    ]);
  });

  it('ask whether this browser is signed in, and end the session here or everywhere', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock
      .mockResolvedValueOnce(answered(200, { enabled: true, signedIn: false, secondFactor: false }))
      .mockImplementation(() => Promise.resolve(answered(204)));

    expect(await adminApi.session()).toEqual({
      enabled: true,
      signedIn: false,
      secondFactor: false,
    });
    await adminApi.signOut();
    await adminApi.endAllSessions();

    expect(
      fetchMock.mock.calls.map(
        ([url, init]) => `${(init as RequestInit).method ?? 'GET'} ${url as string}`,
      ),
    ).toEqual([
      'GET /api/admin/session',
      'DELETE /api/admin/session',
      'POST /api/admin/session/end-all',
    ]);
  });

  it('list the drafts of recipes narrowed by what is chosen, and by nothing left empty', async () => {
    const { adminApi, fetchMock } = await aPage();
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    fetchMock.mockImplementation(() => Promise.resolve(answered(200, page)));
    const asked = async (params?: Parameters<typeof adminApi.listRecipeDrafts>[0]) => {
      expect(await adminApi.listRecipeDrafts(params)).toEqual(page);
      return fetchMock.mock.lastCall![0] as string;
    };

    expect(await asked()).toBe('/api/admin/drafts/recipes');
    for (const [name, value] of [
      ['status', 'PENDING'],
      ['batchId', 'batch-1'],
      ['complexity', 'simple'],
      ['source', 'AI_USER'],
      ['page', 2],
      ['pageSize', 25],
    ])
      expect(await asked({ [name!]: value })).toBe(`/api/admin/drafts/recipes?${name}=${value}`);
    expect(
      await asked({
        status: 'APPROVED',
        batchId: 'b',
        complexity: 'complex',
        source: 'AI',
        page: 3,
        pageSize: 50,
      }),
    ).toBe(
      '/api/admin/drafts/recipes?status=APPROVED&batchId=b&complexity=complex&source=AI&page=3&pageSize=50',
    );
    expect(await asked({ status: '', source: '', page: 0 })).toBe('/api/admin/drafts/recipes');
  });

  it('reject the drafts of names shown at once, with the reason where one is given', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockImplementation(() =>
      Promise.resolve(answered(200, { rejected: [], skipped: [] })),
    );

    await adminApi.rejectIngredientNameDrafts(['one', 'two'], 'curator', 'Not a word for it');
    await adminApi.rejectIngredientNameDrafts(['one'], 'curator');

    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        `${(init as RequestInit).method} ${url as string}`,
        JSON.parse((init as RequestInit).body as string),
      ]),
    ).toEqual([
      [
        'POST /api/admin/drafts/ingredient-names/reject',
        { ids: ['one', 'two'], reviewedByLabel: 'curator', reason: 'Not a word for it' },
      ],
      [
        'POST /api/admin/drafts/ingredient-names/reject',
        { ids: ['one'], reviewedByLabel: 'curator' },
      ],
    ]);
  });

  it('ask for what waits, and for names to be written again', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockImplementation(() => Promise.resolve(answered(200)));

    await adminApi.overview();
    await adminApi.startIngredientNamer({ scope: 'rejected' });
    await adminApi.regenerateIngredientNames({
      scope: 'named',
      ids: ['one'],
      reviewedByLabel: 'curator',
      reason: 'Too general',
    });
    await adminApi.regenerateIngredientNames({ scope: 'unapproved', reviewedByLabel: 'curator' });

    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        `${(init as RequestInit).method ?? 'GET'} ${url as string}`,
        (init as RequestInit).body ? JSON.parse((init as RequestInit).body as string) : null,
      ]),
    ).toEqual([
      ['GET /api/admin/drafts/overview', null],
      ['POST /api/admin/drafts/ingredient-names/generate', { scope: 'rejected' }],
      [
        'POST /api/admin/drafts/ingredient-names/regenerate',
        { scope: 'named', ids: ['one'], reviewedByLabel: 'curator', reason: 'Too general' },
      ],
      [
        'POST /api/admin/drafts/ingredient-names/regenerate',
        { scope: 'unapproved', reviewedByLabel: 'curator' },
      ],
    ]);
  });

  it('ask for the retired ingredients still in use, find one of the catalogue by name, and move what uses one to it', async () => {
    const { adminApi, fetchMock } = await aPage();
    fetchMock.mockImplementation(() => Promise.resolve(answered(200, [])));
    const retired = '11111111-1111-4111-8111-111111111111';
    const curated = '22222222-2222-4222-8222-222222222222';

    await adminApi.retiredIngredients();
    await adminApi.searchIngredients('kasza & mleko');
    await adminApi.replaceIngredient(retired, curated);

    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        `${(init as RequestInit).method ?? 'GET'} ${url as string}`,
        (init as RequestInit).body ?? null,
      ]),
    ).toEqual([
      ['GET /api/admin/ingredients/retired', null],
      ['GET /api/admin/ingredients?search=kasza%20%26%20mleko', null],
      [`POST /api/admin/ingredients/${retired}/replace`, JSON.stringify({ by: curated })],
    ]);
  });
});
