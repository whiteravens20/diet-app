// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import pl from '../../../../messages/pl.json';
import { plain } from '@/testing/spaces';
import { ClearPantryDialog } from './clear-pantry-dialog';

/** What the window says, in Polish, of a pantry with `fresh` rows and `packages` in its freezer. */
function said(fresh: number, packages: number): string {
  const rows = [
    ...Array.from({ length: fresh }, () => ({ frozen: false })),
    ...Array.from({ length: packages }, () => ({ frozen: true })),
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="pl" messages={pl}>
        <ClearPantryDialog
          profileId="6f1c2b1e-7a52-4a3a-9d0e-000000000001"
          profile="Ola"
          rows={rows}
          waiting={false}
          onClose={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const text = plain(
    screen.getByRole('dialog', { name: 'Wyczyścić spiżarnię profilu Ola?' }).textContent,
  );
  cleanup();
  return text;
}

describe('the window that clears the pantry, in Polish', () => {
  it('counts the fresh rows that go in the right form of each number', () => {
    expect(said(1, 0)).toContain('Zniknie 1 świeża pozycja.');
    expect(said(2, 0)).toContain('Znikną 2 świeże pozycje.');
    expect(said(5, 0)).toContain('Zniknie 5 świeżych pozycji.');
    expect(said(22, 0)).toContain('Znikną 22 świeże pozycje.');
    expect(said(0, 1)).toContain('Świeżych pozycji nie ma.');
  });

  it('counts the packages of the freezer, and offers none where there are none', () => {
    expect(said(1, 1)).toContain('Także zamrażarka: 1 paczka');
    expect(said(1, 3)).toContain('Także zamrażarka: 3 paczki');
    expect(said(1, 5)).toContain('Także zamrażarka: 5 paczek');
    expect(said(1, 0)).not.toContain('zamrażarka');
    expect(said(1, 0)).toContain(
      'Tego nie da się cofnąć. Listy zakupów przestaną liczyć te rzeczy jako będące w domu.',
    );
  });
});
