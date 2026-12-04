// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayAfter, type DiaryExport } from '@diet-app/shared';
import { api } from '@/lib/api';
import { localDate } from '@/lib/http';
import * as files from '@/lib/save-file';
import pl from '../../../../messages/pl.json';
import DiaryFiles from './diary-files';

const PROFILE = '6f1c2b1e-7a52-4a3a-9d0e-000000000001';
const today = localDate();
const t = pl.diary.files;

const anExport = (): DiaryExport => ({
  from: dayAfter(today, -29),
  to: today,
  days: [
    {
      date: today,
      target: { calories: 2135, protein: 120, fat: 70, carbs: 250 },
      eaten: { calories: 1820.5, protein: 98.25, fat: 60, carbs: 210 },
      waterMl: 1500,
      weightKg: 80.4,
    },
  ],
  entries: [
    {
      date: today,
      mealType: 'lunch',
      name: '=SUM(A1:A9)',
      servings: null,
      quantity: 150,
      unit: 'g',
      calories: 320.5,
      protein: 20,
      fat: 11,
      carbs: 36,
      alcohol: null,
      estimated: true,
      fromPlan: false,
    },
  ],
});

function shown() {
  vi.spyOn(api, 'get').mockResolvedValue(anExport() as never);
  const saved = vi.spyOn(files, 'saveText').mockImplementation(() => {});
  render(
    <NextIntlClientProvider locale="pl" messages={pl}>
      <DiaryFiles profileId={PROFILE} />
    </NextIntlClientProvider>,
  );
  // Folded at first: opened as a person opens it.
  fireEvent.click(screen.getByText(t.title));
  return saved;
}

describe("the diary's files", () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for the last 30 days at first, and writes the entries in the Polish dialect, a typed formula as text', async () => {
    const saved = shown();
    expect((screen.getByLabelText(t.from) as HTMLInputElement).value).toBe(dayAfter(today, -29));
    expect((screen.getByLabelText(t.to) as HTMLInputElement).value).toBe(today);

    await userEvent.click(screen.getByRole('button', { name: t.entries }));
    await waitFor(() => expect(saved).toHaveBeenCalled());

    expect(api.get).toHaveBeenCalledWith(
      `/diary/export?profileId=${PROFILE}&from=${dayAfter(today, -29)}&to=${today}`,
    );
    const [text, name, type] = saved.mock.calls[0]!;
    expect(name).toBe(`dziennik-wpisy-${dayAfter(today, -29)}_${today}.csv`);
    expect(type).toBe('text/csv');
    const lines = text.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toBe(
      'Data;Posiłek;Nazwa;Ilość;Zjedzone (kcal);Białko (g);Tłuszcz (g);Węglowodany (g);Alkohol (g);Szacunek;Z planu',
    );
    expect(lines[1]).toBe(`${today};Obiad;'=SUM(A1:A9);150 g;320,5;20;11;36;;tak;nie`);
  });

  it('writes the days with what they aimed at, ate, drank and weighed', async () => {
    const saved = shown();

    await userEvent.click(screen.getByRole('button', { name: t.days }));
    await waitFor(() => expect(saved).toHaveBeenCalled());

    const lines = saved.mock.calls[0]![0].replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toBe(
      'Data;Cel (kcal);Zjedzone (kcal);Białko (g);Tłuszcz (g);Węglowodany (g);Woda (ml);Waga (kg)',
    );
    expect(lines[1]).toBe(`${today};2135;1820,5;98,25;60;210;1500;80,4`);
  });

  it('takes no span ending before it begins, and says why', () => {
    shown();
    fireEvent.change(screen.getByLabelText(t.from), { target: { value: today } });
    fireEvent.change(screen.getByLabelText(t.to), { target: { value: dayAfter(today, -1) } });

    expect(screen.getByRole('button', { name: t.entries })).toBeDisabled();
    expect(screen.getByRole('button', { name: t.days })).toBeDisabled();
  });
});
