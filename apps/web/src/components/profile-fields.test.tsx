// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import type { CalorieCalculation, DietType, Profile } from '@diet-app/shared';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { aPreview } from '@/testing/calories';
import { aPublicConfig } from '@/testing/public-config';
import { plain } from '@/testing/spaces';
import { DietFields, OwnTargetField, PaceChoice, RiskNote } from './profile-fields';

const texts = messages.profile;

/** The paces of a body of 70 at a body-mass index under 30: the two faster ones count as half a kilogram. */
function olderPaces(): CalorieCalculation[] {
  return aPreview().paces.map((pace, index) => ({
    ...pace,
    paceHeldForAge: index >= 3,
    warnings: ['older'],
  }));
}

function choice(
  initial: Profile['weeklyLossTarget'],
  paces: CalorieCalculation[],
  sex: Profile['sex'] = null,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaceChoice initial={initial} paces={paces} unit="kg" sex={sex} />
    </NextIntlClientProvider>,
  );
  return screen.getByRole('group', { name: texts.pace });
}

describe('the choice of a pace of loss', () => {
  it('offers every pace to an adult under 65', () => {
    const group = choice('0.5', aPreview().paces, 'male');

    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    expect(within(group).queryByText(plain(texts.paceOlderNote))).toBeNull();
  });

  it('offers from 65 the two slower paces alone, and says why, with the advice for older people', () => {
    const group = choice('0.5', olderPaces(), 'male');

    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    expect(
      within(group).getByText(
        plain(
          'From 65 a plan is made for a loss of at most 0.5 kg a week, so that muscle is not lost with the fat.',
        ),
      ),
    ).toBeInTheDocument();
    expect(within(group).getByText(plain(texts.paceOlderNote))).toBeInTheDocument();
  });

  it('keeps a faster pace the profile has from before, said to count as the slower one', () => {
    const group = choice('1.0', olderPaces(), 'male');
    const radios = within(group).getAllByRole('radio');

    expect(radios).toHaveLength(4);
    expect(radios.at(-1)).toBeChecked();
    expect(within(group).getByText(/counted as 0\.5\s?kg/)).toBeInTheDocument();
  });

  it('says to plan no loss when pregnant or breastfeeding, and nothing of it to a man', () => {
    expect(
      within(choice('0.5', aPreview().paces)).getByText(texts.pacePregnancyNote),
    ).toBeInTheDocument();
    cleanup();
    expect(
      within(choice('0.5', aPreview().paces, 'male')).queryByText(texts.pacePregnancyNote),
    ).toBeNull();
  });
});

describe('a calorie target typed by hand', () => {
  it('says the least this body may type, and holds the field to it', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <OwnTargetField initial={null} least={1123} />
      </NextIntlClientProvider>,
    );
    const field = screen.getByLabelText(new RegExp(`^${texts.manualKcalOverride}`));

    expect(field).toHaveAttribute('min', '1123');
    expect(
      screen.getByText(plain('At least 1123 kcal. Leave it empty and the pace decides.')),
    ).toBeInTheDocument();
  });
});

describe('the risk of a loss for a body under 18 or underweight', () => {
  it('says that no loss is planned, with nothing to tick, and where to turn when underweight', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <RiskNote reasons={['minor', 'underweight']} />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(plain(texts.risk.minor))).toBeInTheDocument();
    expect(screen.getByText(texts.risk.held)).toBeInTheDocument();
    expect(screen.getByText(texts.risk.help)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says nothing for a body without that risk', () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <RiskNote reasons={[]} />
      </NextIntlClientProvider>,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('the choice of a diet', () => {
  function diet(first: DietType, locale: 'en' | 'pl' = 'en') {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.setQueryData(['config'], aPublicConfig());
    render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale={locale} messages={locale === 'en' ? messages : pl}>
          <DietFields diet={first} split={null} meals={false} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    return screen.getByRole('combobox', {
      name: (locale === 'en' ? messages : pl).profile.dietType,
    });
  }

  it('says what a day of the diet chosen aims at, read with the choice', async () => {
    const select = diet('balanced');
    expect(select).toHaveAccessibleDescription(
      'A day of this diet aims at 25% of its energy from protein, 30% from fat and 45% from carbohydrate.',
    );

    await userEvent.selectOptions(select, 'keto');
    // Keto's carbohydrate less its fibre is a ceiling, and its caution comes with it.
    expect(
      screen.getByText(
        'A day of this diet aims at 25% of its energy from protein, 70% from fat and at most 5% from carbohydrate less its fibre.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(texts.dietCaution.lowCarb)).toBeInTheDocument();
  });

  it('cautions on vegan and high-protein, and says nothing of a split on the custom diet', async () => {
    const select = diet('vegan');
    expect(screen.getByText(texts.dietCaution.vegan)).toBeInTheDocument();

    await userEvent.selectOptions(select, 'high_protein');
    expect(screen.getByText(texts.dietCaution.highProtein)).toBeInTheDocument();
    expect(screen.queryByText(texts.dietCaution.vegan)).toBeNull();

    await userEvent.selectOptions(select, 'custom');
    expect(screen.queryByText(/A day of this diet aims at/)).toBeNull();
    expect(select).not.toHaveAttribute('aria-describedby');
  });

  it("says on any other diet that one's own percentages come with the custom diet, and nothing of it on the custom diet", async () => {
    const select = diet('balanced');
    const said = 'Your own percentages, or protein per kg, come with the “Custom” diet.';
    expect(screen.getByText(said)).toBeInTheDocument();

    await userEvent.selectOptions(select, 'custom');
    expect(screen.queryByText(said)).toBeNull();
    cleanup();

    diet('keto', 'pl');
    expect(
      screen.getByText('Własne procenty albo białko na kg daje dieta „Własna”.'),
    ).toBeInTheDocument();
  });

  it('says it in Polish', () => {
    diet('low_carb', 'pl');
    expect(
      screen.getByText(
        plain(
          'Dzień tej diety celuje w 30% energii z białka, 50% z tłuszczów i najwyżej 20% z węglowodanów bez błonnika.',
        ),
      ),
    ).toBeInTheDocument();
  });
});
