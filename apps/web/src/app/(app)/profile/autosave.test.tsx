// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aProfile } from '@/testing/plan';
import messages from '../../../../messages/en.json';
import { useAutosave } from './autosave';

const PROFILE = aProfile();
const ADDRESS = `/profiles/${PROFILE.id}`;
const request = vi.spyOn(api, 'request');
const settled = vi.fn();

/** A field of the form by its name: typed into, one of some choices, or a box. */
type FieldOf = { name: string } & (
  | { typed: string; type?: string; min?: number; max?: number; step?: number }
  | { choices: string[]; was: string }
  | { ticked: boolean }
);

/** A form of the profile page's kind with these fields alone, and what it says of its changes. */
function Form({ fields }: { fields: FieldOf[] }) {
  const form = useRef<HTMLFormElement>(null);
  const autosave = useAutosave(PROFILE, 'kg', form, () => undefined);
  return (
    <form
      ref={form}
      aria-label="profile"
      onChange={autosave.onChange}
      onBlur={autosave.onBlur}
      onSubmit={autosave.onSubmit}
    >
      {fields.map((field) => (
        <div key={field.name}>
          <label htmlFor={`profile-${field.name}`}>{field.name}</label>
          {'choices' in field ? (
            <select id={`profile-${field.name}`} name={field.name} defaultValue={field.was}>
              {field.choices.map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          ) : 'ticked' in field ? (
            <input
              id={`profile-${field.name}`}
              type="checkbox"
              name={field.name}
              defaultChecked={field.ticked}
            />
          ) : (
            <input
              id={`profile-${field.name}`}
              name={field.name}
              type={field.type ?? 'number'}
              defaultValue={field.typed}
              min={field.min}
              max={field.max}
              step={field.step}
            />
          )}
          {autosave.errorOf(field.name) && <p role="alert">{autosave.errorOf(field.name)}</p>}
        </div>
      ))}
      <output>{autosave.status}</output>
      <button type="button" onClick={() => void autosave.settle().then(settled)}>
        settle
      </button>
    </form>
  );
}

const shown = (...fields: FieldOf[]) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <Form fields={fields} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const status = () => screen.getByRole('status').textContent;
/** What was sent, each change with its address. */
const sent = () =>
  request.mock.calls.map(([path, init]) => [path, JSON.parse(String(init?.body)) as unknown]);

beforeEach(() => {
  settled.mockReset();
  request.mockReset().mockResolvedValue(PROFILE);
});

describe('a field of the profile that is changed', () => {
  it.each<[FieldOf, string, address: string, object]>([
    [{ name: 'name', typed: 'Me', type: 'text' }, ' Ola ', ADDRESS, { name: 'Ola' }],
    [{ name: 'age', typed: '30' }, '31', ADDRESS, { age: 31 }],
    [{ name: 'heightCm', typed: '180' }, '181', ADDRESS, { heightCm: 181 }],
    [{ name: 'weight', typed: '80', step: 0.1 }, '79.5', ADDRESS, { weightKg: 79.5 }],
    [
      { name: 'maxConsecutiveDaysSameMeal', typed: '2' },
      '3',
      `${ADDRESS}/preferences`,
      { maxConsecutiveDaysSameMeal: 3 },
    ],
    [
      { name: 'maxTimesPerWeekSameMeal', typed: '3' },
      '4',
      `${ADDRESS}/preferences`,
      { maxTimesPerWeekSameMeal: 4 },
    ],
    [
      { name: 'inventoryBiasResetEvery', typed: '5' },
      '6',
      `${ADDRESS}/preferences`,
      { inventoryBiasResetEvery: 6 },
    ],
    [{ name: 'waterTarget', typed: '2000' }, '', ADDRESS, { waterTargetMl: null }],
    [{ name: 'manualCalorieTarget', typed: '' }, '1900', ADDRESS, { manualCalorieTarget: 1900 }],
  ])('by typing is kept once it is left: %o', async (of, value, address, change) => {
    shown(of);
    await userEvent.clear(field(of.name));
    if (value) await userEvent.type(field(of.name), value);
    expect(request).not.toHaveBeenCalled();

    await userEvent.tab();

    await waitFor(() => expect(status()).toBe('saved'));
    expect(sent()).toEqual([[address, change]]);
  });

  it.each<[string, was: string, chosen: string, object]>([
    ['sex', 'female', '', { sex: null }],
    ['sex', '', 'male', { sex: 'male' }],
    ['activityLevel', 'moderate', 'active', { activityLevel: 'active' }],
    ['weeklyLossTarget', '0.5', '', { weeklyLossTarget: null }],
    ['weightReminderCadence', 'weekly', 'off', { weightReminderCadence: 'off' }],
    ['mealCount', '4', '5', { mealCount: 5 }],
    ['diaryReminderHour', '20', '21', { diaryReminderHour: 21 }],
  ])('by choosing is kept at once: %s, from “%s” to “%s”', async (name, was, chosen, change) => {
    shown({ name, choices: [was, chosen], was });

    await userEvent.selectOptions(field(name), chosen);

    await waitFor(() => expect(sent()).toEqual([[ADDRESS, change]]));
  });

  it.each(['waterTracking', 'mealShares', 'cookingReminders', 'waterReminders', 'diaryReminders'])(
    'by a tick is kept at once, on and off: %s',
    async (name) => {
      shown({ name, ticked: false });

      await userEvent.click(field(name));
      await waitFor(() => expect(sent()).toEqual([[ADDRESS, { [name]: true }]]));
      await userEvent.click(field(name));

      await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      expect(sent()[1]).toEqual([ADDRESS, { [name]: false }]);
    },
  );

  it('is not sent where it was left as it was, nor where it is no part of the profile', async () => {
    shown({ name: 'age', typed: '30' }, { name: 'search', typed: '', type: 'text' });

    await userEvent.click(field('age'));
    await userEvent.tab();
    await userEvent.type(field('search'), 'oats');
    await userEvent.tab();

    expect(request).not.toHaveBeenCalled();
    expect(status()).toBe('idle');
  });

  it('is kept by the Enter key, once', async () => {
    shown({ name: 'age', typed: '30' }, { name: 'heightCm', typed: '180' });
    await userEvent.clear(field('age'));
    await userEvent.type(field('age'), '33');

    // The form is not sent by the browser, which would leave the page: false says that it was told not to.
    expect(fireEvent.submit(screen.getByRole('form', { name: 'profile' }))).toBe(false);
    await waitFor(() => expect(sent()).toEqual([[ADDRESS, { age: 33 }]]));
    await userEvent.tab();

    await waitFor(() => expect(status()).toBe('saved'));
    expect(sent()).toHaveLength(1);
  });
});

describe('a change of the profile that was not kept', () => {
  it('is said by its field, with why, and sent nowhere where the field may not hold it', async () => {
    shown({ name: 'age', typed: '30', min: 16, max: 100, step: 1 });

    await userEvent.clear(field('age'));
    await userEvent.type(field('age'), '12');
    await userEvent.tab();

    expect(await screen.findByRole('alert')).toHaveTextContent('Type a number from 16 to 100.');
    expect(request).not.toHaveBeenCalled();
    expect(status()).toBe('failed');
  });

  it('is said by its field where the server refuses it, and no more once another is kept', async () => {
    request.mockRejectedValueOnce(new ApiClientError(400, 'VALIDATION_FAILED', 'No.'));
    shown({ name: 'age', typed: '30' });
    const type = async (value: string) => {
      await userEvent.clear(field('age'));
      await userEvent.type(field('age'), value);
      await userEvent.tab();
    };

    await type('31');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await type('32');

    await waitFor(() => expect(status()).toBe('saved'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('for want of a connection is said once for the form, and no more by the field refused before', async () => {
    request
      .mockRejectedValueOnce(new ApiClientError(400, 'VALIDATION_FAILED', 'No.'))
      .mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    shown({ name: 'age', typed: '30' });
    await userEvent.type(field('age'), '{Backspace}1');
    await userEvent.tab();
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await userEvent.type(field('age'), '{Backspace}2');
    await userEvent.tab();

    await waitFor(() => expect(status()).toBe('offline'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is sent once more when the form is to be left, which then knows whether all was kept', async () => {
    request.mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    shown({ name: 'age', typed: '30' });
    await userEvent.type(field('age'), '{Backspace}1');
    const leave = screen.getByRole('button', { name: 'settle' });
    await userEvent.click(leave);
    await waitFor(() => expect(settled).toHaveBeenLastCalledWith(false));

    request.mockResolvedValue(PROFILE);
    await userEvent.click(leave);

    await waitFor(() => expect(settled).toHaveBeenLastCalledWith(true));
    expect(sent().at(-1)).toEqual([ADDRESS, { age: 31 }]);
  });
});
