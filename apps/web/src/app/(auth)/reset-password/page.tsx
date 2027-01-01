// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PasswordField } from '@/components/ui/password-field';
import { OutcomeTitle } from '@/components/outcome-title';
import { heldRuns } from '@/lib/held-runs';

/**
 * Step 2 of password reset — read the `token` query param from the email link,
 * collect a new password, submit. On success we send the user to /login.
 */
function ResetPasswordInner() {
  const router = useRouter();
  const params = useSearchParams();
  const t = useTranslations('auth');
  const tRules = useTranslations('auth.passwordRules');
  const errorText = useErrorText();
  const token = params.get('token') ?? '';
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);

  // Brief pause so the user sees the confirmation, then off to login, unless they went elsewhere by then.
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => router.push('/login'), 1500);
    return () => clearTimeout(timer);
  }, [done, router]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const f = new FormData(event.currentTarget);
    const password = String(f.get('password'));
    // The sentence stands at the field it is about.
    const different = password !== String(f.get('confirm'));
    setMismatch(different);
    if (different) {
      setLoading(false);
      return;
    }
    try {
      await api.post('/auth/password-reset/confirm', { token, password });
      setDone(true);
    } catch (err) {
      setError(errorText(err, t('resetFailed')));
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle level={1} className="text-xl">
            {t('missingTokenTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {t.rich('missingTokenBody', {
              link: (chunks) => (
                <Link href="/forgot-password" className="text-primary underline underline-offset-2">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (done) {
    return (
      <Card className="w-full max-w-sm">
        <CardHeader>
          <OutcomeTitle level={1} className="text-xl">
            {t('newPasswordDone')}
          </OutcomeTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">{t('redirecting')}</CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle level={1} className="text-xl">
          {t('newPasswordTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <PasswordField
            label={t('newPasswordField')}
            name="password"
            required
            minLength={12}
            autoComplete="new-password"
          />
          <PasswordField
            label={t('confirmPasswordField')}
            error={mismatch ? t('passwordsDontMatch') : undefined}
            name="confirm"
            required
            minLength={12}
            autoComplete="new-password"
            aria-invalid={mismatch || undefined}
          />
          <ul className="-mt-2 space-y-0.5 text-xs text-muted-foreground">
            <li>• {heldRuns(tRules('minLength'))}</li>
            <li>• {tRules('case')}</li>
            <li>• {tRules('digit')}</li>
          </ul>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t('submitting') : t('newPasswordSubmit')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordInner />
    </Suspense>
  );
}
