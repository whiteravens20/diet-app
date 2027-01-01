// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactElement } from 'react';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register =
  vi.fn<(family: { family: string; fonts: { src: string; fontWeight: number }[] }) => void>();
const registerHyphenationCallback = vi.fn<(parts: (word: string) => string[]) => void>();
// A document is drawn in a worker of the browser: what counts here is what it is told to fetch.
vi.mock('@react-pdf/renderer', () => ({
  Font: { register, registerHyphenationCallback },
  Image: 'pdf-picture',
}));

/** What the application serves by itself, under the address of a file. */
const served = (address: string): boolean => {
  const { origin, pathname } = new URL(address);
  return origin === window.location.origin && existsSync(join(__dirname, '../../public', pathname));
};

describe("what the application's documents share", () => {
  beforeEach(() => {
    vi.resetModules();
    register.mockClear();
  });

  it('is one typeface in two weights, named once however many documents are made', async () => {
    const { ensureFontRegistered } = await import('./pdf-common');

    ensureFontRegistered();
    ensureFontRegistered();

    expect(register).toHaveBeenCalledTimes(1);
    const [{ family, fonts }] = register.mock.calls[0]!;
    expect(family).toBe('Inter');
    expect(fonts.map(({ fontWeight }) => fontWeight)).toEqual([400, 700]);
    expect(new Set(fonts.map(({ src }) => src)).size).toBe(2);
    // From the instance itself: one without a way out has its documents all the same.
    for (const { src } of fonts) expect(served(src), src).toBe(true);
  });

  it('is that a word stays whole, whatever its language, but for one longer than a line', async () => {
    const { ensureFontRegistered } = await import('./pdf-common');
    ensureFontRegistered();
    const parts = registerHyphenationCallback.mock.calls.at(-1)![0];

    for (const word of ['najwcześniej', 'pełnoziarnistego', '(mam)', 'buckwheat'])
      expect(parts(word)).toEqual([word]);
    const long = 'Pierogiruskiezesmażonącebulkąiśmietanąodserca';
    expect(parts(long).length).toBeGreaterThan(1);
    expect(parts(long).join('')).toBe(long);
  });

  it('is the mark at their head, a file of the instance in the size asked for', async () => {
    const { Mark } = await import('./pdf-common');
    const drawn = (size?: number) =>
      (Mark({ size }) as ReactElement<{ src: string; style: Record<string, number> }>).props;

    expect(served(drawn().src)).toBe(true);
    expect(drawn().style).toMatchObject({ width: 22, height: 22 });
    expect(drawn(40).style).toMatchObject({ width: 40, height: 40, borderRadius: 8 });
  });
});
