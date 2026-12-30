// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFile, saveText } from './save-file';

describe('handing the browser a file to keep', () => {
  /** What was done, in the order it was done in: a file is given back only once it has been taken. */
  let done: string[];
  let made: Blob[];

  beforeEach(() => {
    done = [];
    made = [];
    // The DOM the tests run in makes no address for a file, and follows no link.
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (file: Blob) => `blob:${made.push(file)}`,
        revokeObjectURL: (address: string) => done.push(`gave ${address} back`),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      done.push(`took ${this.href} as ${this.download}${this.isConnected ? '' : ', off the page'}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives it under its name, leaves nothing on the page and lets go of it afterwards', () => {
    const file = new Blob(['%PDF']);

    saveFile(file, 'lista-zakupow.pdf');

    expect(made).toEqual([file]);
    expect(done).toEqual(['took blob:1 as lista-zakupow.pdf', 'gave blob:1 back']);
    expect(document.querySelector('a')).toBeNull();
  });

  it('writes a text as UTF-8 and says what kind of file it is', async () => {
    saveText('Dzień;Posiłek\nśroda;żurek\n', 'jadłospis.csv', 'text/csv');

    expect(done[0]).toBe('took blob:1 as jadłospis.csv');
    expect(made[0]!.type).toBe('text/csv;charset=utf-8');
    expect(await made[0]!.text()).toBe('Dzień;Posiłek\nśroda;żurek\n');
  });
});
