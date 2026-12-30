// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LogOut } from 'lucide-react';
import type { Locale, ReviewerSessionDto } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { PasswordField } from '@/components/ui/password-field';
import { ApiClientError } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { reviewApi, type ReviewStatusDto } from '@/lib/review-api';
import { useConfig } from '@/lib/use-config';
import { ProductQueuePanel, type ProductQueueApi } from '@/components/product-queue-panel';
import { ReviewQueue } from './review-queue';
import { useFormat } from '@/lib/use-format';

type View = 'loading' | 'disabled' | 'login' | 'session' | 'unreachable';

/** What the reviewers do with products sent to the base. */
const PRODUCT_QUEUE: ProductQueueApi = {
  queue: () => reviewApi.productQueue(),
  accept: (id, updatedAt) => reviewApi.acceptProduct(id, updatedAt),
  reject: (id, updatedAt, reason) => reviewApi.rejectProduct(id, updatedAt, reason),
};

/**
 * Top-level controller for `/review` — picks between disabled / login /
 * authenticated session states.
 */
export function ReviewSurface() {
  const t = useTranslations('review');
  const [view, setView] = useState<View>('loading');
  const [status, setStatus] = useState<ReviewStatusDto | null>(null);
  const [session, setSession] = useState<ReviewerSessionDto | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [s, sess] = await Promise.all([reviewApi.status(), reviewApi.session()]);
      setStatus(s);
      if (!s.enabled || !s.passwordSet) {
        setView('disabled');
        return;
      }
      if (sess.session) {
        setSession(sess.session);
        setView('session');
      } else {
        setSession(null);
        setView('login');
      }
    } catch {
      setView('unreachable');
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refresh();
    })();
  }, [refresh]);

  if (view === 'loading') {
    return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  }
  if (view === 'unreachable') {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardContent className="space-y-3 pt-6 text-sm">
          <p role="alert">{t('unreachable')}</p>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            {t('retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (view === 'disabled' || !status) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('disabledTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">{t('disabledExplain')}</CardContent>
      </Card>
    );
  }
  if (view === 'login') {
    return <ReviewLoginForm onLoggedIn={() => void refresh()} />;
  }
  if (session) {
    return (
      <ReviewSession
        session={session}
        locales={status.locales}
        onLogout={async () => {
          try {
            await reviewApi.logout();
          } catch {
            // Logout failure is harmless; we'll refresh anyway.
          }
          await refresh();
        }}
      />
    );
  }
  return null;
}

function ReviewLoginForm({ onLoggedIn }: { onLoggedIn: () => void }) {
  const t = useTranslations('review');
  const errorText = useErrorText();
  const [password, setPassword] = useState('');
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (password.length === 0 || label.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      await reviewApi.login({ password, label });
      onLoggedIn();
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.code === 'INVALID_REVIEWER_PASSWORD'
          ? t('loginBadPassword')
          : errorText(err, t('loginFailed')),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>{t('loginTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <Field label={t('loginLabel')}>
            <Input
              autoComplete="off"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t('loginLabelPlaceholder')}
              maxLength={80}
            />
          </Field>
          <PasswordField
            label={t('loginPassword')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={200}
          />
          <Button
            type="submit"
            className="w-full"
            disabled={submitting || password.length === 0 || label.length === 0}
          >
            {submitting ? t('loginSubmitting') : t('login')}
          </Button>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('loginHint')}</p>
        </form>
      </CardContent>
    </Card>
  );
}

function ReviewSession({
  session,
  locales,
  onLogout,
}: {
  session: ReviewerSessionDto;
  locales: Locale[];
  onLogout: () => Promise<void>;
}) {
  const t = useTranslations('review');
  const tLocale = useTranslations('review.locales');
  const fmt = useFormat();
  const [locale, setLocale] = useState<Locale | null>(locales[0] ?? null);
  const [kind, setKind] = useState<'recipe' | 'ingredient-name' | 'product'>('recipe');
  const [waiting, setWaiting] = useState<{
    recipes: number;
    names: number;
    products: number | undefined;
  } | null>(null);
  const productsOffered = useConfig().data?.products.offered === true;

  const localeOptions = useMemo(() => locales, [locales]);

  // How many wait of each kind, by the totals of their lists. Should it fail, the queue says so itself.
  const loadWaiting = useCallback(async (): Promise<void> => {
    if (!locale) return;
    try {
      const recipes = await reviewApi.listRecipeSlices(locale, { pageSize: 1 });
      const names = await reviewApi.listIngredientNameSlices(locale, { pageSize: 1 });
      const products = productsOffered ? await reviewApi.productQueue() : undefined;
      setWaiting({ recipes: recipes.total, names: names.total, products: products?.total });
    } catch {
      setWaiting(null);
    }
  }, [locale, productsOffered]);

  useEffect(() => {
    void (async () => {
      await loadWaiting();
    })();
  }, [loadWaiting]);

  if (!locale) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">{t('noLocales')}</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="text-sm font-medium">{session.label}</p>
              <p className="text-xs text-muted-foreground">
                {t('sessionSince', { date: fmt.moment(session.issuedAt) })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-md border bg-muted/30 p-1">
              {localeOptions.map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={locale === l}
                  onClick={() => setLocale(l)}
                  className={`rounded px-3 py-1 text-xs ${
                    locale === l
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {tLocale(l)}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 rounded-md border bg-muted/30 p-1">
              <button
                type="button"
                aria-pressed={kind === 'recipe'}
                onClick={() => setKind('recipe')}
                className={`rounded px-3 py-1 text-xs ${
                  kind === 'recipe'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {t('kindRecipe')}
                <WaitingCount count={waiting?.recipes} />
              </button>
              <button
                type="button"
                aria-pressed={kind === 'ingredient-name'}
                onClick={() => setKind('ingredient-name')}
                className={`rounded px-3 py-1 text-xs ${
                  kind === 'ingredient-name'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {t('kindIngredientName')}
                <WaitingCount count={waiting?.names} />
              </button>
              {productsOffered && (
                <button
                  type="button"
                  aria-pressed={kind === 'product'}
                  onClick={() => setKind('product')}
                  className={`rounded px-3 py-1 text-xs ${
                    kind === 'product'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {t('kindProduct')}
                  <WaitingCount count={waiting?.products} />
                </button>
              )}
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void onLogout()}>
            <LogOut className="mr-1 h-3 w-3" />
            {t('logout')}
          </Button>
        </CardContent>
      </Card>

      {kind === 'product' ? (
        <Card>
          <CardContent className="pt-6">
            <ProductQueuePanel source={PRODUCT_QUEUE} onChanged={loadWaiting} />
          </CardContent>
        </Card>
      ) : (
        <ReviewQueue locale={locale} kind={kind} onDecided={loadWaiting} />
      )}
    </div>
  );
}

/** How many wait of a kind, beside its name. */
function WaitingCount({ count }: { count: number | undefined }) {
  const t = useTranslations('review');
  if (!count) return null;
  return (
    <>
      <span aria-hidden className="ml-1.5 tabular-nums">
        {count}
      </span>
      <span className="sr-only">{`, ${t('waiting', { count })}`}</span>
    </>
  );
}
