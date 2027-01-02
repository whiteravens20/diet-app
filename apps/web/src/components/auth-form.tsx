// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { AuthResponse, LoginResponse } from '@diet-app/shared';
import { MAX_DISPLAY_NAME_LENGTH } from '@diet-app/shared/options';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { PasswordField } from '@/components/ui/password-field';
import { SecondStepCode } from '@/components/second-step-code';
import { TurnstileWidget } from '@/components/turnstile-widget';
import { api, COOKIE_SESSION } from '@/lib/api';
import { ApiClientError, wasAnswered } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { session } from '@/lib/session';
import { useConfig } from '@/lib/use-config';
import { returnPath } from '@/lib/return-path';
import { heldRuns } from '@/lib/held-runs';

/** The page the visitor was on when they were sent here, or the home page: read when it is needed, from the address. */
const wanted = (): string => returnPath(new URLSearchParams(window.location.search).get('next'));

/** Shared login / registration form. */
export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const t = useTranslations('auth');
  const worded = useErrorText();
  const tRules = useTranslations('auth.passwordRules');
  const tSecond = useTranslations('secondFactor');
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [loading, setLoading] = useState(false);
  const config = useConfig();
  const turnstile = config.data?.turnstile;
  const [token, setToken] = useState<string | null>(null);
  // Bumped to force a fresh Turnstile challenge after a failed submit.
  const [widgetKey, setWidgetKey] = useState(0);
  const needsToken = Boolean(turnstile?.enabled && turnstile.siteKey);
  // What an account with two-step sign-in got for its password: the form then asks for the code.
  const [challenge, setChallenge] = useState<string | null>(null);

  // Somebody who is signed in already has nothing to do here: a link from
  // outside the application arrives without the session's cookie, is sent to
  // this page, and goes on from it.
  useEffect(() => {
    if (session.exists()) session.load(wanted());
  }, []);

  /** A Turnstile token is good for one request: the next one needs a new challenge. */
  function renewToken() {
    if (!needsToken) return;
    setToken(null);
    setWidgetKey((k) => k + 1);
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    // A password typed twice, as it is typed blind: an account is not made on a mistyped one.
    const different = mode === 'register' && form.get('password') !== form.get('confirm');
    setMismatch(different);
    if (different) return;
    setLoading(true);
    const body = {
      email: String(form.get('email')),
      password: String(form.get('password')),
      ...(mode === 'register' ? { displayName: String(form.get('displayName')) } : {}),
      ...(needsToken ? { turnstileToken: token ?? undefined } : {}),
    };
    try {
      const answer = await api.post<LoginResponse>(`/auth/${mode}`, body, COOKIE_SESSION);
      if ('secondFactor' in answer) {
        setChallenge(answer.secondFactor.challenge);
        return;
      }
      session.begin(answer);
      session.load(wanted());
    } catch (err) {
      setError(worded(err));
      // Pressed again after no answer, it is the same request: with the token of the first, which the API may have used.
      if (wasAnswered(err)) renewToken();
    } finally {
      setLoading(false);
    }
  }

  async function onCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const code = String(new FormData(event.currentTarget).get('code'));
    try {
      session.begin(
        await api.post<AuthResponse>(
          '/auth/login/second-factor',
          { challenge, code },
          COOKIE_SESSION,
        ),
      );
      session.load(wanted());
    } catch (err) {
      setError(worded(err));
      // A sign-in that took too long begins again, with the password.
      if (err instanceof ApiClientError && err.code === 'INVALID_SIGN_IN_CHALLENGE')
        backToPassword(false);
    } finally {
      setLoading(false);
    }
  }

  function backToPassword(clear = true) {
    setChallenge(null);
    if (clear) setError(null);
    renewToken();
  }

  if (challenge) {
    return (
      // A form of its own: without the key its field would be the email field of the form before, with the address still in it.
      <Card key="second-step" className="w-full max-w-sm">
        <CardHeader>
          <CardTitle level={1} className="text-xl">
            {tSecond('title')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCode} className="space-y-4">
            <p className="text-sm text-muted-foreground">{tSecond('signInBody')}</p>
            <SecondStepCode autoFocus />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? t('submitting') : t('signInButton')}
            </Button>
          </form>
          <p className="mt-4 text-center text-sm">
            <button
              type="button"
              className="text-muted-foreground hover:underline"
              onClick={() => backToPassword()}
            >
              {tSecond('signInBack')}
            </button>
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card key="first-step" className="w-full max-w-sm">
      <CardHeader>
        <CardTitle level={1} className="text-xl">
          {mode === 'login' ? t('welcomeBack') : t('createAccount')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          {mode === 'register' && (
            <Field label={t('name')}>
              <Input
                name="displayName"
                required
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                placeholder="Alex"
                autoComplete="name"
              />
            </Field>
          )}
          <Field label={t('email')}>
            <Input name="email" type="email" required autoComplete="email" />
          </Field>
          <PasswordField
            label={t('password')}
            name="password"
            required
            minLength={mode === 'register' ? 12 : 1}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
          {mode === 'register' && (
            <PasswordField
              label={t('repeatPassword')}
              error={mismatch ? t('passwordsDontMatch') : undefined}
              name="confirm"
              required
              minLength={12}
              autoComplete="new-password"
              aria-invalid={mismatch || undefined}
            />
          )}
          {/* The reset link arrives by email, so it is offered only where email is configured. */}
          {mode === 'login' && config.data?.email.enabled && (
            <p className="-mt-2 text-right text-xs">
              <Link
                href="/forgot-password"
                className="inline-flex min-h-6 items-center text-muted-foreground hover:underline"
              >
                {t('forgotPassword')}
              </Link>
            </p>
          )}
          {mode === 'register' && (
            <ul className="-mt-2 space-y-0.5 text-xs text-muted-foreground">
              <li>• {heldRuns(tRules('minLength'))}</li>
              <li>• {tRules('case')}</li>
              <li>• {tRules('digit')}</li>
            </ul>
          )}
          {needsToken && turnstile?.siteKey && (
            <TurnstileWidget key={widgetKey} siteKey={turnstile.siteKey} onToken={setToken} />
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={loading || (needsToken && !token)}>
            {loading
              ? t('submitting')
              : mode === 'login'
                ? t('signInButton')
                : t('createAccountButton')}
          </Button>
          {mode === 'register' && (
            <p className="text-center text-xs text-muted-foreground">
              {t.rich('termsConsent', {
                link: (chunks) => (
                  <Link
                    href="/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline underline-offset-2"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {mode === 'login' ? (
            <>
              {t('noAccount')}{' '}
              <Link href="/register" className="text-primary underline underline-offset-2">
                {t('createAccountButton')}
              </Link>
            </>
          ) : (
            <>
              {t('hasAccount')}{' '}
              <Link href="/login" className="text-primary underline underline-offset-2">
                {t('signInButton')}
              </Link>
            </>
          )}
        </p>
      </CardContent>
    </Card>
  );
}
