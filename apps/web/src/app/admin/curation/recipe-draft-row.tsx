// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/** One recipe draft: what it is, as it is read and as it is edited, with its reviews. */
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { Cuisine, DishTraits } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { Input, OptionalFrame } from '@/components/ui/input';
import { adminApi, type RecipeDraft, type RecipeDraftPatch } from '@/lib/admin-api';
import { useAllergenName } from '@/lib/use-allergen-name';
import { useDraftErrorText, useSkipReasonText } from '@/lib/use-draft-error';
import { LocaleReviewMatrix } from './locale-review-matrix';
import { RecipeEditor, RecipePreview, RecipeTagSelects, editOf } from './recipe-editor';
import { useReviewSignature } from './review-signature';
import { DOT } from '@/lib/figure-line';
import { holdLetters } from '@/lib/held-letters';
import { heldRuns } from '@/lib/held-runs';

export function RecipeDraftRow({
  draft,
  onChanged,
  onOpenRecipe,
}: {
  draft: RecipeDraft;
  onChanged: () => void;
  /** Open the recipe of the instance's library a shipped draft became, where it is changed. */
  onOpenRecipe?: (id: string) => void;
}) {
  const t = useTranslations('admin.curation');
  const errorText = useDraftErrorText();
  const tErrors = useTranslations('errors');
  const skipReason = useSkipReasonText();
  const allergenName = useAllergenName();
  const signature = useReviewSignature();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(() => editOf(draft));
  // The list read again brings the draft as it is now, a reviewer's correction among it: the fields take it in, unless
  // they are being typed in.
  const [read, setRead] = useState(draft);
  if (draft !== read && !editing) {
    setRead(draft);
    setEdit(editOf(draft));
  }
  const [preview, setPreview] = useState<{
    caloriesPerServing: number;
    proteinPerServing: number;
    fatPerServing: number;
    carbsPerServing: number;
    allergens: string[];
    complexity: string;
  } | null>(null);

  // What the API refused, in the reader's language: each rule the edit broke,
  // else the text of the refusal's code.
  const messageFor = (err: unknown): string => errorText(err, String(err));

  /** Run a change to the draft; true when it went through. */
  const handle = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setWorking(true);
    setError(null);
    try {
      await fn();
      onChanged();
      return true;
    } catch (err) {
      setError(messageFor(err));
      return false;
    } finally {
      setWorking(false);
    }
  };

  // For AI_USER drafts the structural fields are read-only — sending them
  // would trip the backend's `DRAFT_STRUCTURAL_EDIT_FORBIDDEN` guard even
  // when the values haven't changed, so we strip them from the patch payload.
  // Admin-batch drafts (`AI` / `EXTERNAL` / `MANUAL`) still send everything.
  const buildPatch = (): RecipeDraftPatch =>
    lockStructural
      ? {
          titles: edit.titles,
          descriptions: edit.descriptions,
          steps: edit.steps,
        }
      : {
          titles: edit.titles,
          descriptions: edit.descriptions,
          steps: edit.steps,
          servings: edit.servings,
          prepMinutes: edit.prepMinutes,
          cookMinutes: edit.cookMinutes,
          ingredients: edit.ingredients,
        };

  const runDryRun = async () => {
    setError(null);
    try {
      const next = await adminApi.patchRecipeDraft(draft.id, buildPatch(), true);
      setPreview({
        caloriesPerServing: next.caloriesPerServing,
        proteinPerServing: next.proteinPerServing,
        fatPerServing: next.fatPerServing,
        carbsPerServing: next.carbsPerServing,
        allergens: next.allergens,
        complexity: next.complexity,
      });
    } catch (err) {
      setError(messageFor(err));
    }
  };

  const onSave = () => {
    // A refused edit stays in the form: what was typed is not thrown away. A saved one is
    // opened again as the draft kept it, without a step that was left empty.
    void handle(async () =>
      setEdit(editOf(await adminApi.patchRecipeDraft(draft.id, buildPatch(), false))),
    ).then((saved) => {
      if (!saved) return;
      setEditing(false);
      setPreview(null);
    });
  };

  const onCancelEdit = () => {
    setEdit(editOf(draft));
    setPreview(null);
    setError(null);
    setEditing(false);
  };

  // What each language was last decided: taking the same decision again would only ask for a name and say it twice.
  const decided = new Map(draft.localeReviews.map((review) => [review.locale, review.action]));
  const onApprove = (locale: string) => {
    const label = signature.take();
    if (!label) return;
    void handle(() => adminApi.approveRecipeDraft(draft.id, locale, label));
  };
  const onReject = (locale: string) => {
    const label = signature.take();
    if (!label) return;
    void handle(() =>
      adminApi.rejectRecipeDraft(draft.id, locale, label, reason.trim() || undefined),
    ).then((done) => {
      if (done) setReason('');
    });
  };
  const onDelete = () => {
    if (!window.confirm(t('deleteConfirm'))) return;
    void handle(() => adminApi.deleteRecipeDraft(draft.id));
  };
  const onPromote = () => {
    if (!window.confirm(t('promoteConfirm'))) return;
    void handle(() => adminApi.promoteRecipeDraft(draft.id));
  };
  // The slug alone: the reviews stand, since no reviewer approved a slug.
  const onChangeSlug = () => {
    const slug = window.prompt(t('slugPrompt'), draft.slug)?.trim();
    if (!slug || slug === draft.slug) return;
    void handle(() => adminApi.patchRecipeDraft(draft.id, { slug }, false));
  };

  // The cuisine alone: like the slug it is no part of what the reviewers approved.
  const onChangeCuisine = (cuisine: Cuisine | null) => {
    void handle(() => adminApi.patchRecipeDraft(draft.id, { cuisine }, false));
  };

  // The traits of the dish, no part of the text either. One set on a draft from before drafts had them gives the
  // other two as its ingredients and title suggest, the way the dish is read without them.
  const onChangeTraits = (change: Partial<DishTraits>) => {
    void handle(() => adminApi.patchRecipeDraft(draft.id, { traits: change }, false));
  };

  // AI_USER drafts mirror personal Recipe rows owned by the user. Editing
  // structural fields would invalidate the fingerprint + the linked Recipe's
  // nutrition recompute, so the editor locks ingredients / servings / times
  // and the only way to restructure is to promote-then-edit-curated.
  const isUserDraft = draft.source === 'AI_USER';
  const lockStructural = isUserDraft;
  const canPromote = isUserDraft && draft.status === 'APPROVED';

  const nutr = preview ?? draft;
  // By its English name, or by that of the one language a user wrote it in.
  const called = draft.titles.en ? 'en' : (draft.locales[0] ?? 'en');

  return (
    <li className="rounded-md border border-border p-3 text-sm">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-start justify-between gap-2 text-left"
      >
        {/* As wide as its words read well, or the marks beside it go under it: with no width of its own it gave way to them, to a letter a line. */}
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-medium" lang={called}>
            {holdLetters(draft.titles[called] ?? '', called)}
          </p>
          <p className="text-xs text-muted-foreground" lang={called}>
            {holdLetters(draft.descriptions[called] ?? '', called)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isUserDraft && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-foreground">
              {t('sourceUserBadge')}
            </span>
          )}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
            {t(`complexity_${draft.complexity}`)}
          </span>
          <LocaleReviewMatrix
            expectedLocales={draft.locales}
            localeReviews={draft.localeReviews}
            status={draft.status}
            compact
          />
        </div>
      </button>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {heldRuns(
            t('nutritionStrip', {
              kcal: nutr.caloriesPerServing,
              protein: nutr.proteinPerServing,
              fat: nutr.fatPerServing,
              carbs: nutr.carbsPerServing,
            }),
          )}
        </span>
        <span>{heldRuns(t('servings', { count: draft.servings }))}</span>
        <span>
          {heldRuns(t('timeStrip', { prep: draft.prepMinutes, cook: draft.cookMinutes }))}
        </span>
        {nutr.allergens.length > 0 && (
          <span>{t('allergensLabel', { list: nutr.allergens.map(allergenName).join(', ') })}</span>
        )}
        <span className="font-mono">{t('slugStrip', { slug: draft.slug })}</span>
      </div>

      {expanded && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          {editing ? (
            <RecipeEditor
              edit={edit}
              locales={draft.locales}
              onChange={setEdit}
              onDryRun={runDryRun}
              lockStructural={lockStructural}
            />
          ) : (
            <RecipePreview
              recipe={{
                ...draft,
                source: draft.provenanceLicense
                  ? { url: draft.provenanceUrl, license: draft.provenanceLicense }
                  : null,
              }}
            />
          )}
          {isUserDraft && (
            <p className="text-xs text-muted-foreground italic">{t('userDraftHint')}</p>
          )}
          {/* Said before the press, which would only be refused. */}
          {canPromote && draft.libraryBlock && (
            <div className="space-y-1 rounded-md border border-warning/40 bg-warning/5 px-2 py-1 text-xs">
              <p>{`${tErrors('DRAFT_NOT_SHIPPABLE')} ${skipReason(draft.libraryBlock)}`}</p>
              {draft.libraryBlock.startsWith('unknown-slug-at-ship') && (
                <p className="text-muted-foreground">{t('promoteBlockedHint')}</p>
              )}
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs"
            >
              {error}
            </p>
          )}

          <LocaleReviewMatrix
            expectedLocales={draft.locales}
            localeReviews={draft.localeReviews}
            pastReviews={draft.pastReviews}
            status={draft.status}
          />

          {/* A shipped draft shows the recipe as it shipped; the recipe itself is changed in the library. */}
          {draft.status === 'SHIPPED' && draft.promotedRecipeId && onOpenRecipe && (
            <p className="text-xs text-muted-foreground">{t('shippedHint')}</p>
          )}

          {!editing && draft.status !== 'SHIPPED' && draft.status !== 'REJECTED' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label htmlFor={reasonId} className="text-muted-foreground">
                {t('rejectReason')}
              </label>
              <OptionalFrame className="w-full sm:w-80">
                <Input
                  id={reasonId}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  className="h-8 w-full"
                />
              </OptionalFrame>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {editing ? (
              <>
                <Button size="sm" disabled={working} onClick={onSave}>
                  {t('save')}
                </Button>
                <Button size="sm" variant="outline" disabled={working} onClick={onCancelEdit}>
                  {t('cancel')}
                </Button>
              </>
            ) : (
              <>
                {draft.status === 'SHIPPED' && draft.promotedRecipeId && onOpenRecipe && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenRecipe(draft.promotedRecipeId!)}
                  >
                    {t('openRecipe')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={working || draft.status === 'SHIPPED'}
                  onClick={() => setEditing(true)}
                >
                  {t('edit')}
                </Button>
                {draft.status !== 'SHIPPED' &&
                  draft.locales.map((locale) => (
                    <span key={locale} className="flex items-center gap-1">
                      <Button
                        size="sm"
                        disabled={working || decided.get(locale) === 'APPROVE'}
                        onClick={() => onApprove(locale)}
                      >
                        {t('approve')}
                        {DOT}
                        {locale}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={working || decided.get(locale) === 'REJECT'}
                        onClick={() => onReject(locale)}
                      >
                        {t('reject')}
                        {DOT}
                        {locale}
                      </Button>
                    </span>
                  ))}
                {canPromote && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={working || Boolean(draft.libraryBlock)}
                    onClick={onPromote}
                  >
                    {t('promoteButton')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={working || draft.status === 'SHIPPED'}
                  onClick={onChangeSlug}
                >
                  {t('changeSlug')}
                </Button>
                <RecipeTagSelects
                  cuisine={draft.cuisine}
                  traits={draft.traits}
                  disabled={working || draft.status === 'SHIPPED'}
                  onCuisine={onChangeCuisine}
                  onTraits={onChangeTraits}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={working || draft.status === 'SHIPPED'}
                  onClick={onDelete}
                >
                  {t('deleteAction')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
