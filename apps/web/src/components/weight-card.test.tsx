// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile, WeightDay, WeightEntry, WeightUnit } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { wholeText } from '@/testing/spaces';
import messages from '../../messages/en.json';
import plMessages from '../../messages/pl.json';
import { WeightCard } from './weight-card';

// The chart is fetched on demand and draws nothing in a DOM without a size: a stand-in says which line it was given.
vi.mock('next/dynamic', async () => {
  const { createElement } = await import('react');
  return {
    default: () => (props: { target: { value: number; label: string } | null }) =>
      createElement(
        'p',
        { 'data-testid': 'weight-chart' },
        props.target ? `A line at ${props.target.value}: ${props.target.label}` : 'No line',
      ),
  };
});

const aProfile = (over: Partial<Profile> = {}): Profile =>
  ({
    id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f',
    name: 'Me',
    weightKg: 80,
    targetWeightKg: null,
    targetWeightBy: null,
    mealShares: false,
    ...over,
  }) as Profile;

/** What the page of the card and those beside it show of the profile, each counting how often it was read. */
function Beside({ profileId, reads }: { profileId: string; reads: Record<string, number> }) {
  const counted = (what: string) => () => {
    reads[what] = (reads[what] ?? 0) + 1;
    return Promise.resolve(null);
  };
  useQuery({ queryKey: ['profiles'], queryFn: counted('profiles') });
  useQuery({ queryKey: ['calories', profileId], queryFn: counted('calories') });
  useQuery({ queryKey: ['diary', profileId, '2026-11-06'], queryFn: counted('diary') });
  useQuery({ queryKey: ['week-summary', profileId, '2026-11-05'], queryFn: counted('week') });
  useQuery({ queryKey: ['expenditure', profileId], queryFn: counted('expenditure') });
  return null;
}

const eachRead = (times: number) => ({
  profiles: times,
  calories: times,
  diary: times,
  week: times,
  expenditure: times,
});

/**
 * The card of `profile` for an account that weighs in `unit` (null leaves it to where the reader
 * is), with the weights it logged and their days, beside what other pages show of the profile.
 */
async function shown(
  profile: Profile,
  unit: WeightUnit | null,
  logged: { entries?: WeightEntry[]; days?: WeightDay[] } = {},
  locale: 'en' | 'pl' = 'en',
) {
  const texts = locale === 'pl' ? plMessages : messages;
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/users/me'
        ? { weightUnit: unit }
        : path.startsWith('/weights/days?')
          ? (logged.days ?? [])
          : path.startsWith('/weights?')
            ? (logged.entries ?? [])
            : []) as never,
    ),
  );
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  const reads: Record<string, number> = {};
  render(
    <NextIntlClientProvider locale={locale} messages={texts}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <WeightCard profile={profile} />
        <Beside profileId={profile.id} reads={reads} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  const field = await screen.findByLabelText(
    texts.weightCard.formLabel.replace('{unit}', unit ?? 'kg'),
  );
  await waitFor(() => expect(reads).toEqual(eachRead(1)));
  return {
    post,
    field,
    reads,
    log: () => userEvent.click(screen.getByRole('button', { name: texts.weightCard.log })),
  };
}

const anEntry = (over: Partial<WeightEntry> = {}): WeightEntry => ({
  id: '0b8f5d0e-3c1a-4f7e-9a51-2d6c7e8f9a0b',
  profileId: aProfile().id,
  kg: 79,
  recordedAt: '2026-11-05T07:00:00.000Z',
  createdAt: '2026-11-05T07:00:00.000Z',
  ...over,
});

/** Two days of weights: the fewest a trend is drawn from. */
const TWO_DAYS = [
  { date: '2026-11-04', kg: 79.4, mean: 79.4 },
  { date: '2026-11-05', kg: 79, mean: 79.2 },
];

describe('the weights a profile logs', () => {
  const languages = Object.getOwnPropertyDescriptor(window.navigator, 'languages');

  afterEach(() => {
    vi.restoreAllMocks();
    if (languages) Object.defineProperty(window.navigator, 'languages', languages);
  });

  it("are drawn as the API gives them by day, in the reader's time zone", async () => {
    await shown(aProfile(), 'kg');

    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(api.get).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`^/weights/days\\?profileId=${aProfile().id}&since=[^&]+&timeZone=${zone}$`),
      ),
    );
  });

  it('are typed and shown in kilograms for an account that chose them, and sent as typed', async () => {
    const { post, field, log } = await shown(aProfile(), 'kg');

    expect(field).toHaveAttribute('placeholder', '80');
    expect(screen.getByText('Registered weight: 80 kg')).toBeInTheDocument();
    await userEvent.type(field, '79.4');
    await log();

    expect(post).toHaveBeenCalledWith('/weights', { profileId: aProfile().id, kg: 79.4 });
  });

  it("suggest the profile's weight as the reader's language writes a number: a decimal comma in Polish", async () => {
    const { field } = await shown(aProfile({ weightKg: 64.2 }), 'kg', {}, 'pl');

    expect(field).toHaveAttribute('placeholder', '64,2');
  });

  it('are typed and shown in pounds for an account that chose them, and sent in kilograms', async () => {
    const { post, field, log } = await shown(aProfile({ targetWeightKg: 70 }), 'lb');

    expect(field).toHaveAttribute('placeholder', '176.4');
    // The weight it began with and the one it works towards, both in its unit.
    expect(
      screen.getByText(wholeText('Registered weight: 176.4 lb · working towards 154.3 lb')),
    ).toBeInTheDocument();
    await userEvent.type(field, '175');
    await log();

    expect(post).toHaveBeenCalledWith('/weights', { profileId: aProfile().id, kg: 79.38 });
  });

  it('refuse a weight outside what a body weighs, by bounds in the unit of the account', async () => {
    const { post, field, log } = await shown(aProfile(), 'lb');

    // 30 and 400 kg, as pounds: the browser names the bound that was missed.
    expect(field).toHaveAttribute('min', '66.2');
    expect(field).toHaveAttribute('max', '881.8');
    await userEvent.type(field, '50');
    await log();

    expect(field).toBeInvalid();
    expect(post).not.toHaveBeenCalled();
  });

  it("have the profile, its targets, its diary and its week read again once one is logged: the newest weight is the profile's", async () => {
    const { field, log, reads } = await shown(aProfile(), 'kg');

    await userEvent.type(field, '79.4');
    await log();

    await waitFor(() => expect(reads).toEqual(eachRead(2)));
  });

  it('tell a screen reader the entry just logged, and the one a removal leaves the last, not the one the card came with', async () => {
    const logged = { entries: [anEntry()] };
    const { field, log } = await shown(aProfile(), 'kg', logged);
    await screen.findByRole('button', { name: /79\s*kg\s*·\s*Nov\s*5/ });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    logged.entries = [
      anEntry({
        id: '1c9f6e1f-4d2b-4a8f-8b62-3e7d8f9a0b1c',
        kg: 79.4,
        recordedAt: '2026-11-06T07:00:00.000Z',
      }),
      ...logged.entries,
    ];
    await userEvent.type(field, '79.4');
    await log();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/^79\.4\s*kg\s*·\s*Nov\s*6/),
    );

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(api, 'delete').mockResolvedValue(undefined as never);
    logged.entries = logged.entries.slice(1);
    await userEvent.click(
      screen.getByRole('button', { name: new RegExp(messages.weightCard.removeLatest) }),
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/^79\s*kg\s*·\s*Nov\s*5/),
    );
  });

  it("have them read again once the newest is removed, as the one before it becomes the profile's", async () => {
    const entry = anEntry();
    const { reads } = await shown(aProfile(), 'kg', { entries: [entry] });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const remove = vi.spyOn(api, 'delete').mockResolvedValue(undefined as never);

    const button = await screen.findByRole('button', {
      name: new RegExp(messages.weightCard.removeLatest),
    });
    // One run of words, which a narrow card wraps as a line of text: the entry is not a column of its own beside it.
    expect(button.querySelectorAll(':scope > span')).toHaveLength(1);
    await userEvent.click(button);

    expect(remove).toHaveBeenCalledWith(`/weights/${entry.id}`);
    await waitFor(() => expect(reads).toEqual(eachRead(2)));
  });

  it('are drawn with a line at the weight the profile works towards', async () => {
    await shown(aProfile({ targetWeightKg: 72 }), 'kg', { days: TWO_DAYS });

    expect(await screen.findByTestId('weight-chart')).toHaveTextContent(
      `A line at 72: ${messages.weightCard.targetLabel}`,
    );
  });

  it('are drawn with no line while the profile names no weight to work towards, its own weight being the newest logged', async () => {
    await shown(aProfile(), 'kg', { days: TWO_DAYS });

    expect(await screen.findByTestId('weight-chart')).toHaveTextContent('No line');
  });

  it('are not drawn from one weight: a line of words says from which day they are', async () => {
    await shown(aProfile(), 'kg', { days: [{ date: '2026-11-05', kg: 79, mean: 79 }] });

    expect(await screen.findByText(messages.weightCard.emptyState)).toBeInTheDocument();
    expect(screen.queryByTestId('weight-chart')).toBeNull();
  });

  it('go by where the reader is until the account chooses: kilograms outside the countries that weigh in pounds', async () => {
    Object.defineProperty(window.navigator, 'languages', {
      value: ['pl-PL', 'pl'],
      configurable: true,
    });

    const { field } = await shown(aProfile(), null);

    expect(field).toHaveAttribute('placeholder', '80');
  });
});

describe('the weight log, when its days cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says that a weight has to be written first only once it knows of none', async () => {
    let answer: (days: WeightDay[]) => void = () => {};
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path.startsWith('/weights/days?')
        ? new Promise((resolve) => (answer = resolve as typeof answer))
        : Promise.resolve((path === '/users/me' ? { weightUnit: 'kg' } : []) as never),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <WeightCard profile={aProfile()} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(expect.stringMatching(/^\/weights\/days\?/)),
    );
    expect(screen.queryByText(messages.weightCard.emptyState)).toBeNull();
    answer([]);
    expect(await screen.findByText(messages.weightCard.emptyState)).toBeInTheDocument();
  });

  it('says why, and not that a weight has to be written first', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path.startsWith('/weights/days?')
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : Promise.resolve((path === '/users/me' ? { weightUnit: 'kg' } : []) as never),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <WeightCard profile={aProfile()} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.queryByText(messages.weightCard.emptyState)).toBeNull();
  });
});
