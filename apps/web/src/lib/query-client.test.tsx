// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { makeQueryClient } from './query-client';

/** What the server holds, and how often each read asked for it. */
function aServer() {
  const reads: Record<string, number> = {};
  const held: Record<string, string> = { list: 'as made', plan: 'as made', config: 'as set up' };
  return {
    reads,
    read: (what: string) => () => {
      reads[what] = (reads[what] ?? 0) + 1;
      return Promise.resolve(held[what]!);
    },
    /** A change of the plan, which the list follows: written, even where the answer to it is lost (`refuse`). */
    change: (refuse: boolean) => () => {
      held.list = 'out of date';
      return refuse ? Promise.reject(new Error('no answer')) : Promise.resolve();
    },
  };
}

/** Two pages of an application gone through with one button: a plan that is changed, and a list that follows it. */
function Pages({
  server,
  refuse = false,
}: {
  server: ReturnType<typeof aServer>;
  refuse?: boolean;
}) {
  const [at, setAt] = useState<'list' | 'plan'>('list');
  return (
    <>
      <button onClick={() => setAt(at === 'list' ? 'plan' : 'list')}>The other page</button>
      {at === 'list' ? <List server={server} /> : <Plan server={server} refuse={refuse} />}
    </>
  );
}

function List({ server }: { server: ReturnType<typeof aServer> }) {
  const list = useQuery({ queryKey: ['list'], queryFn: server.read('list') });
  const config = useQuery({
    queryKey: ['config'],
    queryFn: server.read('config'),
    staleTime: 300_000,
    meta: { ownTime: true },
  });
  return (
    <p>
      The list is {list.data}, the instance {config.data}
    </p>
  );
}

function Plan({ server, refuse }: { server: ReturnType<typeof aServer>; refuse: boolean }) {
  const plan = useQuery({ queryKey: ['plan'], queryFn: server.read('plan') });
  const change = useMutation({ mutationFn: server.change(refuse) });
  return (
    <>
      <p>The plan is {plan.data}</p>
      <button onClick={() => change.mutate()}>Change</button>
      <p>{change.isIdle || change.isPending ? '' : 'Answered'}</p>
    </>
  );
}

describe('what the browser keeps of the account', () => {
  const open = (refuse = false) => {
    const server = aServer();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <Pages server={server} refuse={refuse} />
      </QueryClientProvider>,
    );
    return server;
  };
  const turn = () => userEvent.click(screen.getByRole('button', { name: 'The other page' }));

  it('is shown again without a request while nothing was changed', async () => {
    const server = open();
    await screen.findByText('The list is as made, the instance as set up');

    await turn();
    await screen.findByText('The plan is as made');
    await turn();

    expect(await screen.findByText(/^The list is as made/)).toBeInTheDocument();
    expect(server.reads).toEqual({ list: 1, plan: 1, config: 1 });
  });

  it.each([
    ['a change made on another page', false],
    ['a change whose answer never came', true],
  ])('is read again where it is shown next, after %s', async (_what, refuse) => {
    const server = open(refuse);
    await screen.findByText('The list is as made, the instance as set up');
    await turn();
    await screen.findByText('The plan is as made');

    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await screen.findByText('Answered');
    // The page that made the change says itself what it reads again at once.
    expect(server.reads).toEqual({ list: 1, plan: 1, config: 1 });
    await turn();

    expect(await screen.findByText(/^The list is out of date/)).toBeInTheDocument();
    // The settings of the instance go by a time of their own.
    await waitFor(() => expect(server.reads).toEqual({ list: 2, plan: 1, config: 1 }));
  });
});

describe('what a read brings', () => {
  const sends = (...events: string[]) => {
    for (const event of events) window.dispatchEvent(new Event(event));
  };
  /** A page that shows what is read, and whether a change of its own was answered. */
  function Page({ read }: { read: () => Promise<string> }) {
    const shown = useQuery({ queryKey: ['shown'], queryFn: read, retry: false });
    const change = useMutation({ mutationFn: () => Promise.resolve() });
    return (
      <>
        <p>{shown.data ?? (shown.isError ? 'It could not be read' : 'On its way')}</p>
        <button onClick={() => change.mutate()}>{change.isSuccess ? 'Changed' : 'Change'}</button>
      </>
    );
  }
  const show = (read: () => Promise<string>) =>
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <Page read={read} />
      </QueryClientProvider>,
    );
  const aMoment = () => act(() => new Promise((later) => setTimeout(later, 60)));

  it.each([
    ['its answer', () => Promise.resolve('It is here'), 'It is here'],
    ['why there is none', () => Promise.reject(new Error('no')), 'It could not be read'],
  ])(
    'is shown once the press it came in the middle of is over: %s',
    async (_what, read, comesTo) => {
      sends('pointerdown');
      show(read);
      await aMoment();
      expect(screen.getByText('On its way')).toBeInTheDocument();

      sends('pointerup', 'click');
      expect(await screen.findByText(comesTo)).toBeInTheDocument();
    },
  );

  it('holds back no answer to a change: a button switched off while it is sent is on again as soon', async () => {
    show(() => Promise.resolve('It is here'));
    await screen.findByText('It is here');

    const button = screen.getByRole('button', { name: 'Change' });
    button.click();
    sends('pointerdown');
    expect(await screen.findByRole('button', { name: 'Changed' })).toBeInTheDocument();
    sends('pointercancel');
  });
});
