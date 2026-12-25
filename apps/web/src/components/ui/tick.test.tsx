// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Tick } from './tick';

/** A box whose tick is the server's to give: a press asks for it, and it stays as it was until the answer. */
function Eaten({ onAsk }: { onAsk: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <label>
        <Tick
          type="checkbox"
          checked={false}
          disabled={busy}
          onChange={() => {
            onAsk();
            setBusy(true);
          }}
        />
        Eaten
      </label>
      <a href="#next">Next</a>
    </>
  );
}

describe('Tick', () => {
  it('keeps the focus while it waits, says it is unavailable, and a press meanwhile asks and shows nothing', async () => {
    const onAsk = vi.fn();
    render(<Eaten onAsk={onAsk} />);
    const box = screen.getByRole('checkbox', { name: 'Eaten' });

    await userEvent.tab();
    await userEvent.keyboard(' ');

    expect(onAsk).toHaveBeenCalledOnce();
    expect(box).toHaveFocus();
    expect(box).not.toBeDisabled();
    expect(box).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard(' ');
    expect(onAsk).toHaveBeenCalledOnce();
    expect(box).not.toBeChecked();
  });

  it('is disabled as any other once the focus has gone on', async () => {
    render(<Eaten onAsk={() => {}} />);
    const box = screen.getByRole('checkbox', { name: 'Eaten' });
    await userEvent.tab();
    await userEvent.keyboard(' ');

    await userEvent.tab();

    expect(box).toBeDisabled();
    expect(box).not.toHaveAttribute('aria-disabled');
  });

  it('is disabled from the start where nothing was pressed', () => {
    render(<Tick type="radio" checked={false} disabled aria-label="Off" />);
    expect(screen.getByRole('radio', { name: 'Off' })).toBeDisabled();
  });
});
