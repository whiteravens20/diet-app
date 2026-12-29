// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/** An account's password and address, and its end. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { type SecondFactorState, type SessionUser } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { session as browserSession } from '@/lib/session';
import { useConfig } from '@/lib/use-config';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { PasswordField } from '@/components/ui/password-field';
import { SecondStepCode } from '@/components/second-step-code';
import { cn } from '@/lib/utils';
import { DOT } from '@/lib/figure-line';

/**
 * Whether the account signs in in two steps (`on`): then a new password, a new address and the account's end ask a code
 * of the second step as well. The card of the second factor asks the same. A refusal that asks for the code (`refused`)
 * turns it on too, where the account's state did not come or came before two-step sign-in was switched on elsewhere.
 */
function useTwoStep(): { on: boolean; refused: (err: unknown) => void } {
  const qc = useQueryClient();
  const [asked, setAsked] = useState(false);
  const state = useQuery({
    queryKey: ['second-factor'],
    queryFn: () => api.get<SecondFactorState>('/users/me/second-factor'),
  });
  return {
    on: asked || (state.data?.enabled ?? false),
    refused: (err) => {
      if (!(err instanceof ApiClientError) || err.code !== 'SECOND_FACTOR_CODE_REQUIRED') return;
      setAsked(true);
      void qc.invalidateQueries({ queryKey: ['second-factor'] });
    },
  };
}

/** The code a form holds, where the account signs in in two steps: nothing to send where it does not. */
const codeOf = (form: FormData, twoStep: boolean): { code?: string } =>
  twoStep ? { code: String(form.get('code') ?? '') } : {};

export function PasswordCard() {
  const t = useTranslations('settings');
  const tAuth = useTranslations('auth');
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const twoStep = useTwoStep();
  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string; code?: string }) =>
      api.post<void>('/users/me/password', body),
    onSuccess: () => {
      setDone(true);
      // Every session of the account ended with the password, this one too: the reader reads that it worked, and signs in again.
      window.setTimeout(() => browserSession.end('/login'), 1200);
    },
    onError: (err) => {
      twoStep.refused(err);
      setError(errorText(err, t('passwordFailed')));
    },
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(false);
    const f = new FormData(event.currentTarget);
    // The new password typed twice, as it is typed blind: every session ends with a change.
    const different = f.get('newPassword') !== f.get('confirm');
    setMismatch(different);
    if (different) return;
    change.mutate({
      currentPassword: String(f.get('currentPassword') ?? ''),
      newPassword: String(f.get('newPassword') ?? ''),
      ...codeOf(f, twoStep.on),
    });
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('password')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid grid-cols-1 max-w-md gap-3 sm:grid-cols-2">
          {/* The current password on a row of its own: the new one and its repeat stand side by side under it. */}
          <div className="sm:col-span-2">
            <PasswordField
              label={t('currentPassword')}
              name="currentPassword"
              required
              autoComplete="current-password"
            />
          </div>
          {twoStep.on && (
            <div className="sm:col-span-2">
              <SecondStepCode />
            </div>
          )}
          <PasswordField
            label={t('newPasswordLabel')}
            name="newPassword"
            required
            minLength={12}
            autoComplete="new-password"
          />
          <PasswordField
            label={t('repeatNewPassword')}
            error={mismatch ? tAuth('passwordsDontMatch') : undefined}
            name="confirm"
            required
            minLength={12}
            autoComplete="new-password"
            aria-invalid={mismatch || undefined}
          />
          <div className="sm:col-span-2">
            <Button type="submit" disabled={change.isPending}>
              {change.isPending ? t('changingPassword') : t('changePassword')}
            </Button>
            {done && (
              <p role="status" className="mt-2 text-xs text-success">
                {t('passwordChanged')}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function EmailCard({ me }: { me: SessionUser }) {
  const t = useTranslations('settings');
  const tConfirm = useTranslations('confirmEmail');
  const errorText = useErrorText();
  const tCommon = useTranslations('common');
  const config = useConfig();
  const emailEnabled = config.data?.email.enabled ?? false;
  const confirmationUnlocksAi = config.data?.email.confirmationUnlocksAi ?? false;
  /** The form of a new address, where it is open: each opening is one of its own. */
  const [editing, setEditing] = useState<object | null>(null);
  // What went wrong: with the address of the form open, said under it; with the link sent again, or an address whose
  // form is put away, by itself.
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [resendDone, setResendDone] = useState(false);
  const twoStep = useTwoStep();

  const change = useMutation({
    mutationFn: (body: { newEmail: string; currentPassword: string; code?: string }) =>
      api.post<void>('/users/me/email', body),
    onMutate: () => {
      setFailed(null);
      return editing;
    },
    onSuccess: (_answer, _body, form) => {
      // One opened meanwhile stays, with the address typed in it.
      if (form !== editing) return;
      setSent(true);
      setEditing(null);
    },
    onError: (err, { newEmail }, form) => {
      twoStep.refused(err);
      const why = errorText(err, t('changeEmailFailed'));
      if (form === editing) setError(why);
      else setFailed(tCommon('about', { what: newEmail, why }));
    },
  });

  const resend = useMutation({
    mutationFn: () => api.post<void>('/users/me/email/resend-verification'),
    onMutate: () => setFailed(null),
    onSuccess: () => setResendDone(true),
    onError: (err) => setFailed(errorText(err, t('resendVerificationFailed'))),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const f = new FormData(event.currentTarget);
    change.mutate({
      newEmail: String(f.get('newEmail') ?? '').trim(),
      currentPassword: String(f.get('currentPassword') ?? ''),
      ...codeOf(f, twoStep.on),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('email')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <p className="font-mono text-sm">{me.email}</p>
          <p className="text-xs text-muted-foreground">
            {me.emailVerified ? t('emailVerified') : t('emailUnverified')}
            {DOT}
            {t('emailHint')}
          </p>
          {!me.emailVerified && emailEnabled && (
            <p className="text-xs text-muted-foreground">
              {tConfirm(confirmationUnlocksAi ? 'worthAi' : 'worthPlain')}
            </p>
          )}
        </div>

        {/* Resend verification — only meaningful when unverified AND mail works. */}
        {!me.emailVerified && emailEnabled && (
          <div>
            {resendDone ? (
              <p role="status" className="text-xs text-success">
                {t('resendVerificationSent')}
              </p>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resend.isPending}
                onClick={() => resend.mutate()}
              >
                {resend.isPending ? t('resendVerificationSending') : t('resendVerification')}
              </Button>
            )}
          </div>
        )}

        {/* Change email — gated entirely on SMTP being configured. */}
        {sent ? (
          <p role="status" className="text-xs text-success">
            {t('changeEmailSent')}
          </p>
        ) : emailEnabled ? (
          editing ? (
            <form onSubmit={onSubmit} className="grid grid-cols-1 max-w-md gap-3 sm:grid-cols-2">
              <Field label={t('changeEmailNew')}>
                <Input name="newEmail" type="email" required autoComplete="email" />
              </Field>
              <PasswordField
                label={t('currentPassword')}
                name="currentPassword"
                required
                autoComplete="current-password"
              />
              {twoStep.on && (
                <div className="sm:col-span-2">
                  <SecondStepCode />
                </div>
              )}
              <div className="flex items-center gap-2 sm:col-span-2">
                <Button type="submit" disabled={change.isPending}>
                  {change.isPending ? t('changeEmailSending') : t('changeEmailSubmit')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditing(null);
                    setError(null);
                  }}
                >
                  {tCommon('cancel')}
                </Button>
              </div>
            </form>
          ) : (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setError(null);
                  setFailed(null);
                  setEditing({});
                }}
              >
                {t('changeEmail')}
              </Button>
            </div>
          )
        ) : (
          <p className="text-xs italic text-muted-foreground">{t('changeEmailDisabled')}</p>
        )}

        {failed && (
          <p role="alert" className="text-xs text-destructive wrap-anywhere">
            {failed}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function DangerZoneCard({ me }: { me: SessionUser }) {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const tCommon = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const twoStep = useTwoStep();
  // Each confirmation starts the password's field again, hidden: there is no form here whose sending would hide it,
  // so that the Enter key of a field never starts a deletion.
  const [attempt, setAttempt] = useState(0);

  const remove = useMutation({
    mutationFn: () =>
      api.delete<void>('/users/me', {
        currentPassword: password,
        ...(twoStep.on ? { code } : {}),
      }),
    onMutate: () => setError(null),
    // The account is gone, and its session with it.
    onSuccess: () => browserSession.end('/'),
    onError: (err) => {
      // A code is typed afresh after a refusal: a right one works once, and the app shows a new one every half minute.
      setCode('');
      twoStep.refused(err);
      setError(errorText(err, t('deleteFailed')));
    },
  });
  const ready =
    email.trim().toLowerCase() === me.email.toLowerCase() &&
    Boolean(password) &&
    (!twoStep.on || Boolean(code));

  function confirm() {
    if (!ready) return;
    setAttempt((count) => count + 1);
    remove.mutate();
  }

  return (
    <Card className="border-destructive/40 bg-destructive/5">
      <CardHeader>
        <CardTitle>{t('danger')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('dangerSubhead')}</p>
        {!open ? (
          <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
            {t('deleteAccount')}
          </Button>
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-semibold">{t('deleteAccountConfirmTitle')}</p>
            <p className="text-xs text-muted-foreground">{t('deleteAccountConfirmBody')}</p>
            <div className="grid grid-cols-1 max-w-md gap-3 sm:grid-cols-2">
              <Field label={t('deleteAccountTypeEmail')}>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('deleteAccountTypeEmailPlaceholder', { email: me.email })}
                />
              </Field>
              <PasswordField
                key={attempt}
                label={t('deleteAccountTypePassword')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              {twoStep.on && (
                <div className="sm:col-span-2">
                  <SecondStepCode value={code} onChange={setCode} />
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={remove.isPending || !ready}
                onClick={confirm}
              >
                {remove.isPending ? t('deleting') : t('deleteAccountConfirm')}
              </Button>
              {/* Not while the deletion is on its way: nothing would call it back. */}
              <Button
                type="button"
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => {
                  setOpen(false);
                  setEmail('');
                  setPassword('');
                  setCode('');
                  setError(null);
                }}
              >
                {tCommon('cancel')}
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// Keep ts-unused-imports / eslint happy about the cn import used in inline
// className templates above (no-op).
void cn;
