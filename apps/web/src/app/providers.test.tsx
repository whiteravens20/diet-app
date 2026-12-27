// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from './providers';

const reload = vi.fn();

beforeEach(() => {
  reload.mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
});

afterEach(() => {
  vi.unstubAllGlobals();
  // The browser's own cookies again, where a test took them away, and none of the language.
  delete (document as { cookie?: string }).cookie;
  document.cookie = 'NEXT_LOCALE=; Path=/; Max-Age=0';
});

describe('a page on the first visit of a browser', () => {
  it('is loaded again once, for the server to read the language of the browser from the cookie', () => {
    render(<Providers initialPalette="default">The page</Providers>);

    expect(document.cookie).toContain('NEXT_LOCALE=en');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays as it is where the browser keeps no cookie: it would come back the same and be loaded again for ever', () => {
    // As a browser told to refuse cookies has it: what is written is not there to be read.
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: () => undefined,
    });

    render(<Providers initialPalette="default">The page</Providers>);

    expect(screen.getByText('The page')).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});
