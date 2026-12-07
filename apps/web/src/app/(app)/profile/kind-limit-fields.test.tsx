// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../../../messages/en.json';
import { KindLimitFields } from './kind-limit-fields';

const NONE = { maxMealsPerDaySameKind: null, maxMealsPerWeekSameKind: null, kindLimits: [] };
const shown = (diet: 'vegan' | 'vegetarian' | 'balanced') =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <KindLimitFields initial={NONE} diet={diet} />
    </NextIntlClientProvider>,
  );

describe('the limits on meals with one kind of protein', () => {
  it('say on the vegan diet that a limit may leave a day short of its protein', () => {
    shown('vegan');
    expect(screen.getByText(messages.profile.sameKindVeganHint)).toBeInTheDocument();
  });

  it.each(['vegetarian', 'balanced'] as const)('say nothing of it on the %s diet', (diet) => {
    shown(diet);
    expect(screen.getByText(messages.profile.sameKindHint)).toBeInTheDocument();
    expect(screen.queryByText(messages.profile.sameKindVeganHint)).toBeNull();
  });
});
