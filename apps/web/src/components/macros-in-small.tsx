// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useTranslations } from 'next-intl';
import type { MacroKinds } from '@diet-app/shared';
import { carbsBandOf, carbsStandingOf } from '@/lib/carbs-band';
import { heldRuns } from '@/lib/held-runs';
import { kindStandingOf, kindsOfDay } from '@/lib/macro-kinds';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';

const MACROS = ['protein', 'fat', 'carbs'] as const;

type Macros = Record<(typeof MACROS)[number], number>;

/**
 * A day's macronutrients in small print, side by side: each name with what the day holds of it (`held`) under it,
 * "52 z 128 g", its figure in the colour `figure`. One held to a bound or to a diet's band, by the carbohydrate the diet
 * counts (`counted`), has its grams alone there, and under them all a line that says where it stands, in the colour of a
 * warning where it is over and the day `warns` of it.
 */
export function MacrosInSmall({
  held,
  counted,
  target,
  kinds,
  figure,
  warns = false,
  className,
}: {
  held: Macros;
  counted: number | null | undefined;
  target: Macros & { carbsFloor: number | null };
  kinds: MacroKinds | null | undefined;
  figure: string;
  warns?: boolean;
  className?: string;
}) {
  const t = useTranslations('diary');
  const tMeals = useTranslations('todaysMeals');
  const tMacro = useTranslations('macrosLine');
  const fmt = useFormat();
  const band = carbsBandOf(target);
  const kept = kindsOfDay(kinds, target);
  const macros = MACROS.map((macro) => {
    const inBand = macro === 'carbs' && band !== 'none';
    const grams = inBand ? (counted ?? held.carbs) : held[macro];
    const kind = kept[macro];
    const aim = target[macro];
    const standing = inBand ? carbsStandingOf(grams, target) : kindStandingOf(grams, aim, kind);
    return {
      macro,
      name: tMacro(inBand ? 'carbsLessFibre' : macro),
      short: tMacro(macro),
      grams,
      plain: !inBand && kind === 'aim',
      aim,
      over: standing === 'over',
      said: inBand
        ? t('inBand', { band, standing, floor: target.carbsFloor ?? 0, ceiling: aim })
        : t('ofKind', { kind, standing, target: aim }),
    };
  });
  return (
    <div className={cn('space-y-1', className)}>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-x-3 gap-y-1">
        {macros.map(({ macro, short, grams, plain, aim }) => (
          <div key={macro}>
            <dt className="text-xs text-muted-foreground">{short}</dt>
            <dd className="text-sm tabular-nums text-muted-foreground">
              {/* The figure is said apart from its words: "52", then "z 128 g". */}
              <span className={cn('font-semibold', figure)}>
                {fmt.number(Math.round(grams))}
              </span>{' '}
              {plain ? heldRuns(t('ofTarget', { target: aim })) : 'g'}
            </dd>
          </div>
        ))}
      </dl>
      {macros
        .filter(({ plain }) => !plain)
        .map(({ macro, name, over, said }) => (
          <p
            key={macro}
            className={cn('text-xs', warns && over ? 'text-warning' : 'text-muted-foreground')}
          >
            {heldRuns(tMeals('macroLine', { macro: name, standing: said }))}
          </p>
        ))}
    </div>
  );
}
