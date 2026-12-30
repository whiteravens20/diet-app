// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { titled } from '@/i18n/page-title';

export { JustThePage as default } from '@/i18n/page-title';

// Until the browser has read the recipe and calls the page by its name.
export const generateMetadata = titled('recipeModal.title');
