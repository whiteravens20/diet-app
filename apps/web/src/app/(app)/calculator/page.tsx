// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import type { Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { figuresOf, riskOf } from '@/lib/typed-figures';
import { useProfileForm } from '@/lib/use-profile-form';
import { useWeightUnit } from '@/lib/weight-unit';
import { CaloriePreviewPanel, useCaloriePreview } from '@/components/calorie-preview';
import {
  BodyFields,
  DietFields,
  OwnTargetField,
  PaceChoice,
  paceDecidedBy,
  RiskNote,
} from '@/components/profile-fields';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ReadsFailed } from '@/components/load-failed';
import { PageBanner } from '@/components/page-banner';
import { IMAGERY } from '@/lib/imagery';

/**
 * The calculator: what a body, an activity, a pace and a diet come to in a
 * day, worked out as they are typed and never kept. It begins with the
 * figures of a profile of the account, to be changed and looked at ("what if
 * I moved more"), or with an empty form.
 */
export default function CalculatorPage() {
  const t = useTranslations('calculator');
  const unit = useWeightUnit();
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });
  const list = profiles.data ?? [];

  // Whose figures the form begins with: the first profile until one is picked, nobody's (null) when the empty form is.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const from =
    picked === undefined ? (list[0] ?? null) : (list.find((p) => p.id === picked) ?? null);
  // The form is made anew for whoever it begins with, and what was typed into another one is not this one's.
  const formKey = from?.id ?? 'empty';
  const { form, typed, onChange } = useProfileForm(formKey, unit, from?.weightKg ?? null);
  const risk = typed
    ? typed.reasons
    : from
      ? riskOf({ ...from, gramsStand: from.macroGrams !== null })
      : [];
  // What a profile's real expenditure showed stays in its figures whatever is typed over them, as on the profile's page.
  const kept = from?.expenditureCorrectionKcal ?? 0;
  const shown = useCaloriePreview(
    typed
      ? typed.figures && { ...typed.figures, expenditureCorrection: kept }
      : from
        ? figuresOf(from)
        : null,
  );

  return (
    <div className="space-y-8">
      <PageBanner image={IMAGERY.calculator} title={t('title')} subtitle={t('subhead')} />
      {/* The form works without the profiles; that they could not be read is still said. */}
      <ReadsFailed reads={[profiles]} unanswered />

      {/* The form waits for the profiles: one that began empty and then filled itself would take what was typed with it. */}
      {profiles.isLoading ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {list.length > 0 && (
            <div
              role="group"
              aria-label={t('startFrom')}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-sm text-muted-foreground">{t('startFrom')}</span>
              {list.map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  size="sm"
                  variant={from?.id === p.id ? 'primary' : 'outline'}
                  aria-pressed={from?.id === p.id}
                  onClick={() => setPicked(p.id)}
                >
                  {p.name}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant={from === null ? 'primary' : 'outline'}
                aria-pressed={from === null}
                onClick={() => setPicked(null)}
              >
                {t('empty')}
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <Card>
              <CardContent className="pt-6">
                <form
                  key={formKey}
                  ref={form}
                  aria-label={t('title')}
                  onSubmit={(event) => event.preventDefault()}
                  onChange={onChange}
                  className="grid grid-cols-1 gap-4 sm:grid-cols-2"
                >
                  <BodyFields initial={from ?? undefined} unit={unit} />
                  <DietFields
                    onFieldsShown={onChange}
                    diet={from?.dietType ?? 'balanced'}
                    split={from?.customMacroSplit ?? null}
                    perKg={from?.customProteinPerKg ?? null}
                    grams={from?.macroGrams ?? null}
                    gramsNow={shown.preview?.calculation.targetMacros ?? null}
                    target={shown.preview?.calculation.dailyTarget ?? null}
                    weightKg={typed?.figures?.weightKg ?? from?.weightKg ?? null}
                    meals={false}
                  />
                  <PaceChoice
                    initial={from ? from.weeklyLossTarget : '0.5'}
                    paces={shown.preview?.paces}
                    decidedBy={paceDecidedBy(
                      shown.preview?.calculation,
                      (typed ? typed.figures?.manualCalorieTarget : from?.manualCalorieTarget) !=
                        null,
                    )}
                    unit={unit}
                    sex={typed ? (typed.figures?.sex ?? null) : (from?.sex ?? null)}
                    className="sm:col-span-2"
                  />
                  <OwnTargetField
                    initial={from?.manualCalorieTarget ?? null}
                    least={shown.preview?.calculation.leastTypedTarget}
                    gramsStand={Boolean(shown.preview?.calculation.grams)}
                  />
                  <RiskNote reasons={risk} className="sm:col-span-2" />
                </form>
              </CardContent>
            </Card>

            <CaloriePreviewPanel
              {...shown}
              correction={kept}
              heading="h2"
              className="lg:sticky lg:top-6"
            />
          </div>

          <p className="max-w-2xl text-sm text-muted-foreground">
            {t.rich('notKept', {
              profiles: (words) => (
                <Link
                  href="/profile"
                  className="font-medium text-foreground underline underline-offset-2"
                >
                  {words}
                </Link>
              ),
            })}
          </p>
        </>
      )}
    </div>
  );
}
