// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useTranslations } from 'next-intl';
import type { DiaryDay } from '@diet-app/shared';
import { carbsBandOf, carbsStandingOf } from '@/lib/carbs-band';
import { heldRuns } from '@/lib/held-runs';
import { kindStandingOf, kindsOfDay } from '@/lib/macro-kinds';
import { useFormat } from '@/lib/use-format';

const MACROS = ['protein', 'fat', 'carbs'] as const;

/**
 * The macronutrients a day has eaten in small print, side by side: each name with what was eaten of it under it,
 * "52 z 128 g". One held to a bound or to a diet's band has its grams alone there, and under them all a line that says
 * where it stands, in the colour of a warning where it is over.
 */
export function MacrosInSmall({ day }: { day: DiaryDay }) {
  const t = useTranslations('diary');
  const tMeals = useTranslations('todaysMeals');
  const tMacro = useTranslations('macrosLine');
  const fmt = useFormat();
  const band = carbsBandOf(day.target);
  const kinds = kindsOfDay(day.target.kinds, day.target);
  const macros = MACROS.map((macro) => {
    const inBand = macro === 'carbs' && band !== 'none';
    const grams = inBand ? (day.eatenCountedCarbs ?? day.eaten.carbs) : day.eaten[macro];
    const kind = kinds[macro];
    const target = day.target[macro];
    const standing = inBand
      ? carbsStandingOf(grams, day.target)
      : kindStandingOf(grams, target, kind);
    return {
      macro,
      name: tMacro(inBand ? 'carbsLessFibre' : macro),
      short: tMacro(macro),
      grams,
      plain: !inBand && kind === 'aim',
      target,
      over: standing === 'over',
      said: inBand
        ? t('inBand', { band, standing, floor: day.target.carbsFloor ?? 0, ceiling: target })
        : t('ofKind', { kind, standing, target }),
    };
  });
  return (
    <div className="space-y-1">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-x-3 gap-y-1">
        {macros.map(({ macro, short, grams, plain, target }) => (
          <div key={macro}>
            <dt className="text-xs text-muted-foreground">{short}</dt>
            <dd className="text-sm tabular-nums text-muted-foreground">
              {/* The figure is said apart from its words: "52", then "z 128 g". */}
              <span className="font-semibold text-eaten">{fmt.number(Math.round(grams))}</span>{' '}
              {plain ? heldRuns(t('ofTarget', { target })) : 'g'}
            </dd>
          </div>
        ))}
      </dl>
      {macros
        .filter(({ plain }) => !plain)
        .map(({ macro, name, over, said }) => (
          <p key={macro} className={`text-xs ${over ? 'text-warning' : 'text-muted-foreground'}`}>
            {heldRuns(tMeals('macroLine', { macro: name, standing: said }))}
          </p>
        ))}
    </div>
  );
}
