// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { AdminPanel } from './admin-panel';
import { titled } from '@/i18n/page-title';

export const generateMetadata = titled('nav.admin');

export default function AdminPage() {
  return <AdminPanel />;
}
