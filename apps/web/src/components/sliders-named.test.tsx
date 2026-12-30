// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { aProfile } from '@/testing/plan';
import messages from '../../messages/en.json';
import { AiRecipeDraftModal } from './ai-recipe-draft-modal';

const text = messages.aiRecipeDraft;

it('the sliders of a recipe asked of a model have the names of what they set', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <AiRecipeDraftModal
          profile={aProfile()}
          onClose={() => undefined}
          onCreated={() => undefined}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole('checkbox', { name: text.kcalTarget }));
  await userEvent.click(screen.getByRole('checkbox', { name: text.prepTimeMax }));

  const [energy, time] = screen.getAllByRole('slider');
  expect(energy).toHaveAccessibleName(text.kcalTarget);
  expect(time).toHaveAccessibleName(text.prepTimeMax);
});
