// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TakeBackLast } from './take-back-last';

describe('the button that takes back the last entry of a card', () => {
  it('says what it does and which entry, as one run of words a narrow card wraps as a line of text', () => {
    render(
      <TakeBackLast
        label="Remove the last entry"
        which="120 ml · 14:30"
        onClick={() => {}}
        disabled={false}
      />,
    );

    const button = screen.getByRole('button', { name: 'Remove the last entry (120 ml · 14:30)' });
    // One element holds the words, the entry within them: not two side by side, each wrapped in a column of its own.
    const runs = button.querySelectorAll(':scope > span');
    expect(runs).toHaveLength(1);
    expect(runs[0]!.textContent).toBe('Remove the last entry (120 ml · 14:30)');
  });

  it('takes the entry back when pressed, and not while it may not', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <TakeBackLast
        label="Remove the last entry"
        which="120 ml · 14:30"
        onClick={onClick}
        disabled={false}
      />,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledOnce();

    rerender(
      <TakeBackLast
        label="Remove the last entry"
        which="120 ml · 14:30"
        onClick={onClick}
        disabled
      />,
    );
    // Off, and still where the keyboard is.
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledOnce();
  });
});
