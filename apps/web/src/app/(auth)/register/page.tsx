// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { AuthForm } from '@/components/auth-form';
import { titled } from '@/i18n/page-title';

export const generateMetadata = titled('auth.createAccount');

export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
