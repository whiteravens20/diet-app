// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useLanding } from './use-landing';

/** A form in the place of the button that opens it; what is made of it comes when `Answer` is pressed. */
function Page() {
  const land = useLanding();
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState(false);
  const close = (id: string) => () => {
    setOpen(false);
    land(id);
  };
  return (
    <>
      {open ? (
        <form>
          <button type="button" onClick={close('made')}>
            Send
          </button>
          <button type="button" onClick={close('open')}>
            Cancel
          </button>
        </form>
      ) : (
        <button id="open" type="button" onClick={() => setOpen(true)}>
          Open
        </button>
      )}
      {made && (
        <p id="made" tabIndex={-1}>
          Made
        </p>
      )}
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setMade(true)}>
        Answer
      </button>
    </>
  );
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('the focus once a form in its own place closes', () => {
  it('is on what opens it, where it is put aside', async () => {
    render(<Page />);
    await press('Open');
    await press('Cancel');
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('is on what came of it once that is on the page', async () => {
    render(<Page />);
    await press('Open');
    await press('Send');
    expect(document.body).toHaveFocus();
    await press('Answer');
    expect(screen.getByText('Made')).toHaveFocus();
  });

  it('is taken out of a form folded away, where Safari leaves it', async () => {
    render(
      <>
        <div hidden>
          <input aria-label="Folded" />
        </div>
        <Page />
      </>,
    );
    await press('Open');
    await press('Send');
    screen.getByLabelText('Folded').focus();
    await press('Answer');
    expect(screen.getByText('Made')).toHaveFocus();
  });

  it('stays where the reader took it meanwhile', async () => {
    render(<Page />);
    await press('Open');
    await press('Send');
    screen.getByRole('button', { name: 'Open' }).focus();
    await press('Answer');
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
});
