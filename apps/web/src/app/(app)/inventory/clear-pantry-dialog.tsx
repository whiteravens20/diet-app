// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { InventoryItem } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { heldRuns } from '@/lib/held-runs';

/**
 * "Wyczyść spiżarnię": a profile's pantry loses what is fresh and, where the box is ticked, the packages in its
 * freezer. It cannot be taken back, which the window says before, with what the lists and the plans do then. The
 * window sends the clearing itself, and closes once the pantry has it.
 */
export function ClearPantryDialog({
  profileId,
  profile,
  rows,
  waiting,
  onClose,
}: {
  profileId: string;
  /** The name of the profile whose pantry it is. */
  profile: string;
  /** The rows the page shows of the pantry: what is fresh, and the packages of the freezer. */
  rows: Pick<InventoryItem, 'frozen'>[];
  /** A removal of a row sent before is still on its way: nothing is cleared until it is through. */
  waiting: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('inventory');
  const tCommon = useTranslations('common');
  const fmt = useFormat();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [frozen, setFrozen] = useState(false);
  const boxId = useId();
  const clear = useMutation({
    mutationFn: () =>
      api.request<void>(
        `/inventory?${new URLSearchParams({ profileId, frozen: String(frozen) })}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory', profileId] });
    },
  });
  const packages = rows.filter((row) => row.frozen).length;
  const fresh = rows.length - packages;
  const title = t('clearTitle', { name: fmt.text(profile) });
  // Nothing fresh and the freezer left as it is: there is nothing to clear.
  const nothing = fresh === 0 && !frozen;
  const busy = clear.isPending || waiting;
  return (
    <Dialog open onClose={onClose} label={title} className="max-w-md">
      <div className="flex items-center justify-between gap-3 border-b border-border p-4">
        <h2 className="min-w-0 break-words font-semibold">{title}</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {tCommon('close')}
        </Button>
      </div>
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          // Put away before the answer, the window closes no other opened after it.
          if (!nothing && !busy) clear.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <p className="text-sm">{heldRuns(t('clearFresh', { count: fresh }))}</p>
        {packages > 0 && (
          <label htmlFor={boxId} className="flex items-center gap-2 text-sm">
            <input
              id={boxId}
              type="checkbox"
              checked={frozen}
              onChange={(e) => setFrozen(e.target.checked)}
              className="h-4 w-4"
            />
            {heldRuns(t('clearFreezer', { count: packages }))}
          </label>
        )}
        <p className="text-sm text-muted-foreground">
          {t('clearWarning')}
          {frozen && ` ${t('clearWarningFreezer')}`}
        </p>
        {clear.isError && (
          <p role="alert" className="text-xs text-destructive">
            {errorText(clear.error, t('errClear'))}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" variant="destructive" size="sm" disabled={busy || nothing}>
            {t('clearConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
