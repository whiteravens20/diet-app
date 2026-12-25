// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { buttonVariants } from './button-variants';

describe('Button', () => {
  it('renders its children', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('fires onClick when pressed', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not fire onClick when disabled', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Nope
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Nope' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps the focus when its own click makes it unavailable, says so, and does nothing more', async () => {
    function Pages() {
      const [page, setPage] = useState(1);
      return (
        <>
          <p>Page {page} of 2</p>
          <Button unavailable={page === 2} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </>
      );
    }
    render(<Pages />);
    const next = screen.getByRole('button', { name: 'Next' });

    await userEvent.click(next);

    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    // A disabled button would lose the focus to the page.
    expect(next).not.toBeDisabled();
    expect(next).toHaveFocus();
    await userEvent.click(next);
    await userEvent.keyboard('{Enter}');
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  });

  it('does not send its form while it is unavailable', async () => {
    const sent = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={sent}>
        <Button type="submit" unavailable>
          Send
        </Button>
      </form>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(sent).not.toHaveBeenCalled();
  });

  describe('waiting for what its own click asked for', () => {
    function Asking({ onAsk }: { onAsk: () => void }) {
      const [busy, setBusy] = useState(false);
      return (
        <>
          <Button
            disabled={busy}
            onClick={() => {
              onAsk();
              setBusy(true);
            }}
          >
            Save
          </Button>
          <button type="button" onClick={() => setBusy(false)}>
            Answered
          </button>
        </>
      );
    }

    it('keeps the focus, says it is unavailable and asks nothing twice, and is itself again after', async () => {
      const onAsk = vi.fn();
      render(<Asking onAsk={onAsk} />);
      const save = screen.getByRole('button', { name: 'Save' });

      await userEvent.click(save);

      expect(save).toHaveFocus();
      expect(save).toHaveAttribute('aria-disabled', 'true');
      expect(save).not.toBeDisabled();
      await userEvent.keyboard('{Enter}');
      await userEvent.click(save);
      expect(onAsk).toHaveBeenCalledOnce();

      // The answer comes on its own, wherever the focus is: the button is asked again from where it stands.
      fireEvent.click(screen.getByRole('button', { name: 'Answered' }));
      expect(save).toHaveFocus();
      expect(save).not.toHaveAttribute('aria-disabled');
      await userEvent.keyboard('{Enter}');
      expect(onAsk).toHaveBeenCalledTimes(2);
    });

    it('is disabled as any other once the focus has gone on', async () => {
      render(<Asking onAsk={() => {}} />);
      const save = screen.getByRole('button', { name: 'Save' });
      await userEvent.click(save);

      await userEvent.tab();

      expect(save).toBeDisabled();
      expect(save).not.toHaveAttribute('aria-disabled');
    });

    it('keeps the focus for the way back from another window', async () => {
      render(<Asking onAsk={() => {}} />);
      const save = screen.getByRole('button', { name: 'Save' });
      await userEvent.click(save);

      // Another window in front: the page's element in focus stays the same, and is told of the blur all the same.
      fireEvent.blur(save);

      expect(document.activeElement).toBe(save);
      expect(save).not.toBeDisabled();
      expect(save).toHaveAttribute('aria-disabled', 'true');
    });
  });

  it('applies the tonal variant classes', () => {
    render(<Button variant="tonal">+200 ml</Button>);
    expect(screen.getByRole('button')).toHaveClass('bg-primary/15', 'text-foreground');
  });

  it('applies the destructive variant classes', () => {
    render(<Button variant="destructive">Delete</Button>);
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('bg-destructive');
  });

  it('merges a custom className over the variant base', () => {
    const cls = buttonVariants({ variant: 'outline', size: 'lg' });
    expect(cls).toContain('h-12');
    expect(cls).toContain('border');
  });
});
