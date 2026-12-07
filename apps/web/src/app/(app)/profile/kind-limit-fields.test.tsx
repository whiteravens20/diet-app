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
    expect(screen.queryByText(messages.profile.sameKindVegetarianHint)).toBeNull();
  });

  it('say on the vegetarian diet that strict limits may leave days short of their protein', () => {
    shown('vegetarian');
    expect(screen.getByText(messages.profile.sameKindVegetarianHint)).toBeInTheDocument();
    expect(screen.queryByText(messages.profile.sameKindVeganHint)).toBeNull();
  });

  it('say nothing of it on the balanced diet', () => {
    shown('balanced');
    expect(screen.getByText(messages.profile.sameKindHint)).toBeInTheDocument();
    expect(screen.queryByText(messages.profile.sameKindVeganHint)).toBeNull();
    expect(screen.queryByText(messages.profile.sameKindVegetarianHint)).toBeNull();
  });
});
