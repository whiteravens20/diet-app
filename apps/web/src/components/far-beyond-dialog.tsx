// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { FarPart } from '@/lib/counted-amount';
import { useAmount } from '@/lib/ingredient-format';
import { useFormat, type Format } from '@/lib/use-format';

/** A weight as the question says it: whole grams below a kilogram, kilograms to a tenth from one. */
export function weightOf(grams: number, unit: Format['unit']): string {
  const whole = Math.round(grams);
  return whole >= 1000 ? unit(whole / 1000, 'kilogram', 1) : unit(whole, 'gram');
}

/**
 * The question an amount far beyond what it is held against asks before it is kept (`farBeyond`): a sentence for each
 * amount asked about, what it weighs against what it was held against. "Popraw" goes back to the amount, as do Esc and
 * a click beside the window; "Zapisz" keeps it as typed. It is answered once: the closing that follows an answer is
 * none. Fetched when a question is asked, with its sentences: a page that asks none does not carry them.
 */
export function FarBeyondDialog({
  parts,
  onChange,
  onSave,
}: {
  /** The amounts asked about, in the order of their fields. */
  parts: FarPart[];
  onChange: () => void;
  onSave: () => void;
}) {
  const t = useTranslations('farBeyond');
  const amount = useAmount();
  const fmt = useFormat();
  const text = parts
    .map((part) => {
      const said = {
        amount: amount(part.amount, part.unit),
        weight: weightOf(part.grams, fmt.unit),
      };
      return 'need' in part
        ? t('need', { ...said, need: part.need })
        : t('pack', { ...said, pack: weightOf(part.packGrams, fmt.unit) });
    })
    .join(' ');
  const answered = useRef(false);
  function answer(then: () => void): void {
    if (answered.current) return;
    answered.current = true;
    then();
  }
  return (
    <Dialog open onClose={() => answer(onChange)} label={t('title')} className="max-w-md">
      <div className="space-y-4 p-4">
        <h2 className="font-semibold">{t('title')}</h2>
        <p className="text-sm">{text}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => answer(onChange)}>
            {t('change')}
          </Button>
          <Button type="button" size="sm" onClick={() => answer(onSave)}>
            {t('save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
