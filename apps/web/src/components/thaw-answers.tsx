// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import type { CookingReminderPayload, Notification } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { localDate } from '@/lib/http';
import { dayAfter } from '@/lib/plan-dates';
import { useErrorText } from '@/lib/use-error-text';

/** How long what a press saved is said in the reminder's place before the reminder is read and goes. */
const SAID_MS = 4000;

/**
 * The answers of a reminder of what tomorrow takes out of the freezer, while its day has not passed: "Wyjęte" (every
 * package it names) and "Nic nie wyjmuję", and "Wybierz paczki", which opens the plan's day, whose note holds the same
 * answers, the window that chooses and "Cofnij". A press saved says so in the reminder's place ([onSaid]) for a moment,
 * and the reminder is then read and goes. [onGone] closes what showed the reminder once its link is followed.
 */
export function ThawAnswers({
  reminder,
  said,
  onSaid,
  onGone,
}: {
  reminder: Notification;
  said: boolean;
  onSaid: (text: string) => void;
  onGone: () => void;
}) {
  const t = useTranslations('notifications');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [failed, setFailed] = useState<string | null>(null);
  const { date, foods = [] } = reminder.payload as CookingReminderPayload;
  const read = useMutation({
    mutationFn: () => api.post(`/notifications/${reminder.id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications-unread'] }),
  });
  const answer = useMutation({
    mutationFn: (none: boolean) =>
      api.post(
        `/profiles/${reminder.profileId}/thaw`,
        none
          ? { answer: 'none', date }
          : {
              answer: 'taken',
              date,
              taken: foods.flatMap((food) =>
                food.parcels.map((one) => ({
                  planId: food.planId,
                  ingredientId: food.ingredientId,
                  parcel: one.parcel,
                  profileId: one.profileId,
                  amount: one.amount,
                })),
              ),
            },
      ),
    onMutate: () => setFailed(null),
    onSuccess: (_answer, none) => {
      onSaid(t(none ? 'thawNoneDone' : 'thawTakenDone'));
      void qc.invalidateQueries({ queryKey: ['meal-plan'] });
      void qc.invalidateQueries({ queryKey: ['inventory', reminder.profileId] });
      window.setTimeout(() => read.mutate(), SAID_MS);
    },
    onError: (err) => setFailed(errorText(err, t('thawErr'))),
  });
  if (said || foods.length === 0 || date < localDate()) return null;
  return (
    <span className="block space-y-1">
      <span className="flex flex-wrap gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={answer.isPending}
          onClick={() => answer.mutate(false)}
        >
          {t('thawTaken')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={answer.isPending}
          onClick={() => answer.mutate(true)}
        >
          {t('thawNone')}
        </Button>
      </span>
      {failed && (
        <span role="alert" className="block text-xs text-destructive">
          {failed}
        </span>
      )}
      {/* The day before the meal holds the note of what comes out for it, with the window that chooses. */}
      <Link
        href={`/meal-plans?profile=${reminder.profileId}&plan=${foods[0]!.planId}&day=${dayAfter(date, -1)}`}
        onClick={onGone}
        className="inline-block pt-1 text-sm font-medium text-primary underline-offset-2 hover:underline"
      >
        {t('thawPick')}
      </Link>
    </span>
  );
}
