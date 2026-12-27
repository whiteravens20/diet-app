// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { NumberInput } from './number-input';

/** A field of an amount that begins at 80, and what is kept of it. */
function Amount({ empty }: { empty?: number }) {
  const [amount, setAmount] = useState(80);
  return (
    <>
      <NumberInput
        aria-label="Amount"
        step="any"
        value={amount}
        onNumber={setAmount}
        empty={empty}
      />
      <output>{amount}</output>
      <button onClick={() => setAmount(12)}>Another recipe</button>
    </>
  );
}
const field = () => screen.getByRole('spinbutton', { name: 'Amount' });
const kept = () => screen.getByRole('status').textContent;

describe('a field of a number', () => {
  it.each([
    ['0.5', '0.5'],
    ['0.25', '0.25'],
    ['3', '3'],
    ['120', '120'],
  ])('keeps %s as it is typed over another number', async (typed, number) => {
    render(<Amount empty={1} />);

    await userEvent.clear(field());
    await userEvent.type(field(), typed);

    expect(kept()).toBe(number);
  });

  it('stands empty while it is emptied, counts as what an empty one is, and shows that once it is left', async () => {
    render(<Amount empty={1} />);

    await userEvent.clear(field());
    expect(field()).toHaveValue(null);
    expect(kept()).toBe('1');
    await userEvent.tab();

    expect(field()).toHaveValue(1);
  });

  it('shows a number it is given from elsewhere', async () => {
    render(<Amount />);
    await userEvent.type(field(), '0');
    expect(kept()).toBe('800');

    await userEvent.click(screen.getByRole('button', { name: 'Another recipe' }));

    expect(field()).toHaveValue(12);
  });
});
