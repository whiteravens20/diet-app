// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { Copy, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PasswordField } from '@/components/ui/password-field';
import { adminApi, type InstanceSettingsDto } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { copyText } from '@/lib/clipboard';
import { Explain } from './explain';

/**
 * Admin card that manages the reviewer interface — toggle, password,
 * and the shareable `/review` URL the operator hands to invited reviewers.
 *
 * The reviewer interface itself lives at `/review` (a public Next.js route).
 * Toggling this off makes the guard refuse every active session instantly;
 * clearing the password disables login.
 */
export function ReviewerConfigCard() {
  const t = useTranslations('admin.reviewer');
  const tAuth = useTranslations('auth');
  const tCommon = useTranslations('common');
  const errorText = useErrorText();
  const [settings, setSettings] = useState<InstanceSettingsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  // The password typed twice, as it is typed blind: a reviewer is not given a mistyped one.
  const [repeatInput, setRepeatInput] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [savingToggle, setSavingToggle] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [copied, setCopied] = useState(false);

  const read = useCallback(async (): Promise<void> => {
    try {
      const s = await adminApi.instanceSettings();
      setSettings(s);
      setError(null);
    } catch (err) {
      setError(errorText(err, t('loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t, errorText]);
  useEffect(() => {
    void (async () => {
      await read();
    })();
  }, [read]);

  const reviewUrl =
    typeof window === 'undefined'
      ? '/review'
      : new URL('/review', window.location.origin).toString();

  const toggle = async (next: boolean): Promise<void> => {
    setSavingToggle(true);
    setError(null);
    try {
      const updated = await adminApi.patchInstanceSettings({ reviewerEnabled: next });
      setSettings(updated);
    } catch (err) {
      setError(errorText(err, t('toggleFailed')));
    } finally {
      setSavingToggle(false);
    }
  };

  const setPassword = async (next: string): Promise<void> => {
    setSavingPassword(true);
    setError(null);
    try {
      const updated = await adminApi.patchInstanceSettings({ reviewerPassword: next });
      setSettings(updated);
      setPasswordInput('');
      setRepeatInput('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 400) {
        setError(t('passwordLength'));
      } else {
        setError(errorText(err, t('passwordSaveFailed')));
      }
    } finally {
      setSavingPassword(false);
    }
  };

  const copyUrl = (): void => {
    if (typeof window === 'undefined') return;
    // Where the browser gives the page no clipboard, the address stays on the screen to be copied by hand.
    void copyText(reviewUrl).then((done) => {
      if (!done) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const enabled = settings?.reviewerEnabled === true;
  const passwordSet = settings?.reviewerPasswordSet === true;
  const fullyOn = enabled && passwordSet;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {fullyOn ? (
            <ShieldCheck className="h-5 w-5 text-success" />
          ) : (
            <ShieldOff className="h-5 w-5 text-muted-foreground" />
          )}
          {t('title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <Explain>
          <p>{t('explain')}</p>
        </Explain>

        {loading ? (
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        ) : settings === null ? (
          // Whether the page is on is not known: nothing is said of it but why.
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void read()}>
              {tCommon('retry')}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{t('statusLabel')}</p>
                <p className="text-sm text-muted-foreground">
                  {fullyOn
                    ? t('statusEnabled')
                    : enabled && !passwordSet
                      ? t('statusEnabledNoPassword')
                      : t('statusDisabled')}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={enabled ? 'outline' : 'primary'}
                onClick={() => void toggle(!enabled)}
                disabled={savingToggle}
              >
                {enabled ? t('disable') : t('enable')}
              </Button>
            </div>

            {fullyOn ? (
              <div className="space-y-2 rounded-md border border-success/40 bg-success/5 px-3 py-2">
                <p className="text-sm font-medium">{t('shareTitle')}</p>
                <div className="flex items-center gap-2">
                  {/* `min-w-0`: an item of a row is as wide as its text unless told it may be less, and the address then widens the whole page. */}
                  <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 text-xs">
                    {reviewUrl}
                  </code>
                  <Button type="button" size="sm" variant="outline" onClick={copyUrl}>
                    <Copy className="mr-1 h-3 w-3" />
                    {copied ? t('copied') : t('copy')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('shareHint')}</p>
              </div>
            ) : null}

            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (passwordInput.length === 0) return;
                setMismatch(passwordInput !== repeatInput);
                if (passwordInput !== repeatInput) return;
                void setPassword(passwordInput);
              }}
            >
              <PasswordField
                label={passwordSet ? t('rotatePassword') : t('setPassword')}
                autoComplete="new-password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder={t('passwordPlaceholder')}
                minLength={12}
                maxLength={200}
                aria-describedby="reviewer-password-hint"
              />
              <PasswordField
                label={t('repeatPassword')}
                error={mismatch ? tAuth('passwordsDontMatch') : undefined}
                autoComplete="new-password"
                value={repeatInput}
                onChange={(e) => setRepeatInput(e.target.value)}
                minLength={12}
                maxLength={200}
                aria-invalid={mismatch || undefined}
              />
              <p id="reviewer-password-hint" className="text-xs text-muted-foreground">
                {t('passwordHint')}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingPassword || passwordInput.length === 0}
                >
                  {savingPassword ? t('saving') : t('savePassword')}
                </Button>
                {passwordSet ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void setPassword('')}
                    disabled={savingPassword}
                  >
                    {t('clearPassword')}
                  </Button>
                ) : null}
              </div>
            </form>

            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
