// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ReviewSurface } from './review-surface';
import { titled } from '@/i18n/page-title';

export const generateMetadata = titled('review.title');

export default function ReviewPage() {
  return <ReviewSurface />;
}
