// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/** Shipping what was approved: one row, into this instance, with a file for a repository a press further. */
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState } from 'react';
import { ChevronDown, Download, LoaderCircle, Send, ServerCog } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiClientError } from '@/lib/http';
import {
  adminApi,
  saveJsonFile,
  type ShipConfigDto,
  type ShipKind,
  type ShipMode,
  type ShipResponse,
  type ShipSkipped,
} from '@/lib/admin-api';
import { useDraftErrorText, useSkipReasonsText } from '@/lib/use-draft-error';
import { RemoveWithoutIngredient } from './remove-without-ingredient';
import { heldRuns } from '@/lib/held-runs';

export function ShipBar({
  kind,
  onShipped,
  listRead,
}: {
  kind: ShipKind;
  onShipped: () => void | Promise<void>;
  /**
   * How many times the drafts beside the bar were read. A decision on one of
   * them changes how many wait to be shipped, so the bar reads its counts again
   * each time they are read.
   */
  listRead: number;
}) {
  const t = useTranslations('admin.curation');
  const tCommon = useTranslations('common');
  const errorText = useDraftErrorText();
  const [config, setConfig] = useState<ShipConfigDto | null>(null);
  const [busyMode, setBusyMode] = useState<ShipMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Why the state of shipping was not read the last time it was asked for; null once it is.
  const [unanswered, setUnanswered] = useState<unknown>(null);
  const [success, setSuccess] = useState<ShipResponse | null>(null);
  const [heldBack, setHeldBack] = useState<ShipSkipped[]>([]);
  const [currentBusy, setCurrentBusy] = useState<'download' | null>(null);
  const [more, setMore] = useState(false);
  const moreId = useId();

  const refresh = useCallback(async () => {
    try {
      const c = await adminApi.shipConfig();
      setConfig(c);
      setUnanswered(null);
    } catch (err) {
      setUnanswered(err);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refresh();
    })();
  }, [refresh, listRead]);

  const approvedCount =
    kind === 'recipe'
      ? (config?.approvedCounts.recipe ?? 0)
      : (config?.approvedCounts.ingredientName ?? 0);

  const run = async (mode: ShipMode) => {
    setBusyMode(mode);
    setError(null);
    setHeldBack([]);
    setSuccess(null);
    try {
      const res = await adminApi.ship({ kind, mode });
      setSuccess(res);
      await refresh();
      await onShipped();
    } catch (err) {
      setError(errorText(err, String(err)));
      // A ship that ships nothing names the drafts it held back.
      const skipped = err instanceof ApiClientError ? err.details?.skipped : undefined;
      if (Array.isArray(skipped)) setHeldBack(skipped as ShipSkipped[]);
    } finally {
      setBusyMode(null);
    }
  };

  const onMarkShipped = async (draftIds: string[]) => {
    setError(null);
    try {
      await adminApi.shipMarkShipped({ kind, draftIds });
      setSuccess(null);
      await refresh();
      await onShipped();
    } catch (err) {
      setError(errorText(err, String(err)));
    }
  };

  // Drafts of names went from the queue: what waits to be shipped and the list beside the bar are read again.
  const afterRemoval = async () => {
    await refresh();
    await onShipped();
  };

  const downloadCurrent = async () => {
    setCurrentBusy('download');
    setError(null);
    try {
      await adminApi.downloadCurrentOverrides();
    } catch (err) {
      setError(errorText(err, String(err)));
    } finally {
      setCurrentBusy(null);
    }
  };

  // Said in the place of the bar while nothing of it is known, and in it once it is.
  const unread = unanswered !== null && (
    <p
      role="alert"
      className="flex flex-wrap items-center gap-x-2 rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs"
    >
      {errorText(unanswered, String(unanswered))}
      <button
        type="button"
        className="font-medium underline underline-offset-2"
        onClick={() => void refresh()}
      >
        {tCommon('retry')}
      </button>
    </p>
  );
  if (!config) return unread || null;
  const disabled = approvedCount === 0 || busyMode !== null;
  const currentDisabled = busyMode !== null || currentBusy !== null;

  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
      {unread}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">{t('shipHeader')}</span>
        <span className="rounded-full bg-background px-2 py-0.5 text-xs">
          {heldRuns(t('shipApprovedCount', { count: approvedCount }))}
        </span>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="primary"
          disabled={disabled}
          onClick={() => run('local')}
          className="gap-2"
        >
          {busyMode === 'local' ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ServerCog className="h-3.5 w-3.5" />
          )}
          {t('shipModeLocal')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore((open) => !open)}
          className="gap-1"
        >
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${more ? 'rotate-180' : ''}`} />
          {t('shipMore')}
        </Button>
      </div>

      <div id={moreId} hidden={!more} className="mt-3 space-y-3 border-t border-border pt-3">
        <div className="space-y-1">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => run('bundle')}
            className="gap-2"
          >
            {busyMode === 'bundle' ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {t('shipModeBundle')}
          </Button>
          <p className="text-xs text-muted-foreground">{t('shipExplain')}</p>
        </div>
        {kind === 'ingredient-name' && (
          <div className="space-y-1">
            <Button
              size="sm"
              variant="outline"
              disabled={currentDisabled}
              onClick={downloadCurrent}
              className="gap-2"
            >
              {currentBusy === 'download' ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {t('shipCurrentDownload')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('shipCurrentExplain')}</p>
          </div>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-2 rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs"
        >
          {error}
        </p>
      )}
      {error && (
        <div className="text-xs">
          <SkippedDrafts
            skipped={heldBack}
            heading="shipSkipped"
            onRemoved={kind === 'ingredient-name' ? afterRemoval : undefined}
          />
        </div>
      )}
      {success && (
        <ShipSuccess
          result={success}
          onMarkShipped={onMarkShipped}
          onDismiss={() => setSuccess(null)}
          onRemoved={afterRemoval}
        />
      )}
    </div>
  );
}

/**
 * The approved drafts a ship left where they were, each by its slug, with every reason in words. Where it held back names
 * of ingredients the catalogue no longer has, with the way to remove every draft of such a name ([onRemoved]).
 */
function SkippedDrafts({
  skipped,
  heading,
  onRemoved,
}: {
  skipped: ShipSkipped[];
  heading: 'shipSkipped' | 'shipBundleSkipped';
  onRemoved?: () => void | Promise<void>;
}) {
  const t = useTranslations('admin.curation');
  const reasonsText = useSkipReasonsText();
  if (skipped.length === 0) return null;
  const missing = skipped.some((entry) =>
    entry.reasons.some((reason) => reason.startsWith('unknown-slug:')),
  );
  return (
    <div className="mt-1 space-y-2 text-warning">
      <div role="status">
        <p>{t(heading, { count: skipped.length })}</p>
        <ul className="list-disc pl-4">
          {skipped.map((entry) => (
            <li key={entry.draftId}>
              <span className="font-mono">{entry.slug}</span> — {reasonsText(entry.reasons)}
            </li>
          ))}
        </ul>
      </div>
      {missing && onRemoved && <RemoveWithoutIngredient count={null} onRemoved={onRemoved} />}
    </div>
  );
}

function ShipSuccess({
  result,
  onMarkShipped,
  onDismiss,
  onRemoved,
}: {
  result: ShipResponse;
  onMarkShipped: (draftIds: string[]) => void | Promise<void>;
  onDismiss: () => void;
  /** Drafts of names were removed from the queue: the bar and the list read again. */
  onRemoved: () => void | Promise<void>;
}) {
  const t = useTranslations('admin.curation');
  if (result.mode === 'local') {
    return (
      <div className="mt-2 rounded border border-success/40 bg-success/5 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Send className="h-3.5 w-3.5" />
          <strong role="status">
            {heldRuns(t('shipSuccessLocal', { count: result.shippedDraftIds.length }))}
          </strong>
          <span className="flex-1" />
          <button onClick={onDismiss} className="text-muted-foreground hover:underline">
            {t('shipDismiss')}
          </button>
        </div>
        {result.sidecarPaths.length > 0 && (
          <p className="mt-1 text-muted-foreground">
            {t('shipSidecarPath', { path: result.sidecarPaths.join(', ') })}
          </p>
        )}
        {result.sidecarError && (
          <p role="alert" className="mt-1 text-warning">
            {result.sidecarError === 'files-unreadable'
              ? t('shipFilesUnreadable')
              : t('shipSidecarWarning', { error: result.sidecarError })}
          </p>
        )}
        <SkippedDrafts
          skipped={result.skipped}
          heading="shipSkipped"
          onRemoved={result.kind === 'ingredient-name' ? onRemoved : undefined}
        />
      </div>
    );
  }
  // bundle
  return (
    <div className="mt-2 rounded border border-warning/40 bg-warning/5 px-3 py-2 text-xs space-y-1">
      <div className="flex items-center gap-2">
        <Download className="h-3.5 w-3.5" />
        <strong role="status">
          {heldRuns(t('shipBundleReady', { count: result.draftIds.length }))}
        </strong>
        <span className="flex-1" />
        <button onClick={onDismiss} className="text-muted-foreground hover:underline">
          {t('shipDismiss')}
        </button>
      </div>
      <p>
        {t(result.kind === 'recipe' ? 'shipBundleHintRecipes' : 'shipBundleHintNames', {
          file: result.fileName,
        })}
      </p>
      <SkippedDrafts skipped={result.skipped} heading="shipBundleSkipped" />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => saveJsonFile(result.fileName, result.content)}
          className="gap-2"
        >
          <Download className="h-3.5 w-3.5" />
          {t('shipBundleDownload')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onMarkShipped(result.draftIds)}
          className="gap-2"
        >
          <Send className="h-3.5 w-3.5" />
          {t('shipBundleMarkShipped')}
        </Button>
      </div>
    </div>
  );
}
