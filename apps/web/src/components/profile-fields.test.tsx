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
import {
  DietFields,
  OwnTargetField,
  PaceChoice,
  paceDecidedBy,
  proposedGrams,
  RiskNote,
  type PaceDecidedBy,
} from './profile-fields';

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
  decidedBy: PaceDecidedBy = null,
) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaceChoice initial={initial} paces={paces} unit="kg" sex={sex} decidedBy={decidedBy} />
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

  it('says what no pace comes to where grams that stand or a target typed by hand set the target, and which of them does', () => {
    // The two faster paces are slowed: what they come to says so, and a note says why.
    const slowedNote = plain(texts.paceSlowedNote);
    let group = choice('0.5', aPreview().paces, 'male');
    expect(within(group).getByText('2209 kcal a day')).toBeInTheDocument();
    expect(within(group).getByText(slowedNote)).toBeInTheDocument();
    cleanup();

    group = choice('0.5', aPreview().paces, 'male', 'grams');
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    // The pace's name alone: what it comes to, said beside it otherwise, is not.
    expect(within(group).getByRole('radio', { name: /^Lose 0\.5\s+kg a week$/ })).toBeChecked();
    expect(within(group).queryByText(/kcal a day/)).toBeNull();
    expect(within(group).queryByText(slowedNote)).toBeNull();
    expect(
      within(group).getByText(
        'With grams that stand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
    cleanup();

    group = choice('0.5', aPreview().paces, 'male', 'typed');
    expect(within(group).queryByText(/kcal a day/)).toBeNull();
    expect(
      within(group).getByText(
        'With a target typed by hand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
  });

  it('takes the target for set by a target the form holds before grams that stand, by the grams held or not, and by neither where the pace sets it', () => {
    const grams = { calories: 2150, difference: 0, proteinPerKg: 2, proteinOutside: null };
    const figures = (over: Partial<CalorieCalculation>) => aPreview(over).calculation;

    expect(paceDecidedBy(undefined, false)).toBeNull();
    expect(paceDecidedBy(figures({}), false)).toBeNull();
    expect(paceDecidedBy(figures({ source: 'manual_override' }), true)).toBe('typed');
    expect(paceDecidedBy(figures({ source: 'manual_override', grams }), false)).toBe('grams');
    // A target typed beside the grams, which it goes before.
    expect(
      paceDecidedBy(
        figures({ source: 'manual_override', grams: { ...grams, difference: -150 } }),
        true,
      ),
    ).toBe('typed');
    // The maintenance a body planned no loss is held at, with nothing typed: the grams, not a typed target.
    expect(
      paceDecidedBy(
        figures({
          source: 'manual_override',
          goalHeld: true,
          grams: { ...grams, difference: 340 },
        }),
        false,
      ),
    ).toBe('grams');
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

  it('says that the grams that stand decide where it is left empty, while they stand, in both languages', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <OwnTargetField initial={null} least={1123} gramsStand />
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByText(
        plain('At least 1123 kcal. Leave it empty and the grams that stand decide.'),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/the pace decides/)).toBeNull();
    cleanup();

    render(
      <NextIntlClientProvider locale="pl" messages={pl}>
        <OwnTargetField initial={null} least={1123} gramsStand />
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByText(plain('Najmniej 1123 kcal. Zostaw puste, a zdecydują gramy na stałe.')),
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

describe('the grams a form proposes for a target', () => {
  it('come to the target or a few kcal over it, never under it for their rounding', () => {
    // 28, 31 and 41 % of 1200 kcal: 84 g, 41.3 g and 123 g, which rounded each by itself come to 1197.
    const proposed = proposedGrams({ protein: 84, fat: 41.3, carbs: 123 }, 1200);
    expect(proposed).toEqual({ protein: 84, fat: 41, carbs: 124 });
    expect(proposed.protein * 4 + proposed.fat * 9 + proposed.carbs * 4).toBeGreaterThanOrEqual(
      1200,
    );
  });

  it('are the grams as they are where they come to it, are far from it, or no target is known', () => {
    const grams = { protein: 75, fat: 40, carbs: 135 };
    expect(proposedGrams(grams, 1200)).toEqual(grams);
    expect(proposedGrams(grams, 2000)).toEqual(grams);
    expect(proposedGrams(grams, null)).toEqual(grams);
  });
});

describe('the kinds of the macros under the targets', () => {
  const kindsTexts = messages.profile.kinds;
  function lists(diet: DietType, kinds: Profile['macroKinds'] | undefined) {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.setQueryData(['config'], aPublicConfig());
    render(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <form aria-label="profile">
            <DietFields diet={diet} split={null} meals={false} kinds={kinds} />
          </form>
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
  }
  const list = (macro: 'protein' | 'fat' | 'carbs') =>
    screen.queryByRole('combobox', { name: kindsTexts[macro] });

  it('offers protein an aim or a least, fat and carbohydrate an aim or a most, an aim unless the profile keeps another', () => {
    lists('balanced', { protein: 'least', fat: 'aim', carbs: 'aim' });
    expect(
      within(list('protein')!)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([kindsTexts.aim, kindsTexts.least]);
    expect(list('protein')).toHaveValue('least');
    expect(
      within(list('fat')!)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([kindsTexts.aim, kindsTexts.most]);
    expect(list('fat')).toHaveValue('aim');
    expect(list('carbs')).toHaveValue('aim');
    expect(screen.getByRole('group', { name: kindsTexts.title })).toHaveAccessibleDescription(
      plain(kindsTexts.hint),
    );
  });

  it("leaves carbohydrate to keto's band with the diet's targets, and offers no lists where no profile is written", () => {
    lists('keto', null);
    expect(list('carbs')).toBeNull();
    expect(screen.getByText(kindsTexts.band)).toBeInTheDocument();
    expect(list('fat')).toBeInTheDocument();
    cleanup();
    lists('balanced', undefined);
    expect(list('protein')).toBeNull();
  });

  it('says on a plant diet with all three limits that some days may come out a few grams over', async () => {
    lists('vegan', { protein: 'least', fat: 'most', carbs: 'aim' });
    expect(screen.queryByText(plain(kindsTexts.plant))).toBeNull();
    await userEvent.selectOptions(list('carbs')!, 'most');
    expect(screen.getByText(plain(kindsTexts.plant))).toBeInTheDocument();
    cleanup();
    lists('balanced', { protein: 'least', fat: 'most', carbs: 'most' });
    expect(screen.queryByText(plain(kindsTexts.plant))).toBeNull();
  });
});
