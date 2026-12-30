// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { AtTheFoot, FootCard, Outcome } from './foot';
import { FootPlace } from './foot-place';

/** A page whose one button brings a card of a part deep in it, and whose other says a failure, with the place of the app's layout. */
function Page({ place = true }: { place?: boolean }) {
  const [changed, setChanged] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <main>
        <button type="button" onClick={() => setChanged(true)}>
          Swap
        </button>
        <button type="button" onClick={() => setFailed('It did not go through.')}>
          Tick
        </button>
        {failed && (
          <FootCard>
            <Outcome said={failed} onClose={() => setFailed(null)} />
          </FootCard>
        )}
        <section aria-label="The day">
          {changed && (
            <AtTheFoot>
              <p>What the last change came to</p>
            </AtTheFoot>
          )}
        </section>
      </main>
      {place && <FootPlace />}
    </NextIntlClientProvider>
  );
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('the place over the foot of the screen', () => {
  it('takes the cards of every part of the page, a new one over those there', async () => {
    render(<Page />);
    await press('Swap');
    const before = screen.getByText('What the last change came to');
    const place = before.parentElement!;
    expect(screen.getByRole('main')).not.toContainElement(before);
    // The page is pressed through it, and its cards themselves are pressed.
    expect(place).toHaveClass('pointer-events-none', '*:pointer-events-auto');

    await press('Tick');

    const failure = screen.getByRole('alert');
    expect(place).toContainElement(failure);
    // Last in the place, whose column begins at the foot: the card there before stays where it is.
    expect(place).toHaveClass('flex-col-reverse');
    expect(place.firstElementChild).toBe(before);
    expect(place.lastElementChild).toContainElement(failure);
  });

  it('keeps a failure until it is put away', async () => {
    render(<Page />);
    await press('Tick');
    expect(screen.getByRole('alert')).toHaveTextContent('It did not go through.');

    await press(messages.common.close);

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is not needed for a card to be read: a part shown by itself has it where it is written', async () => {
    render(<Page place={false} />);

    await press('Swap');

    expect(screen.getByRole('region', { name: 'The day' })).toHaveTextContent(
      'What the last change came to',
    );
  });
});

describe('what a change came to', () => {
  it('is said as news where it went through, and as an alarm where it did not', () => {
    const shown = (ok: boolean) =>
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <Outcome said={ok ? 'Sent.' : 'Not sent.'} ok={ok} onClose={() => undefined} />
        </NextIntlClientProvider>,
      );
    shown(true);
    shown(false);

    expect(screen.getByRole('status')).toHaveTextContent('Sent.');
    expect(screen.getByRole('alert')).toHaveTextContent('Not sent.');
  });
});
