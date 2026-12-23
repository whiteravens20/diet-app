// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

// Patterns whose time grows with the square of the text they read, or faster: a long row of one
// character then holds the process that reads it. Refused in all that runs, whoever wrote the text;
// a test reads the project's own. The rules find the simple kinds alone, so what reads a stranger's
// text bounds its length too.
import regexp from 'eslint-plugin-regexp';

export default {
  ignores: ['**/*.test.ts', '**/*.test.tsx', 'e2e/**'],
  plugins: { regexp },
  rules: {
    'regexp/no-super-linear-backtracking': ['error', { report: 'potential' }],
    'regexp/no-super-linear-move': [
      'error',
      { report: 'potential', ignorePartial: false, ignoreSticky: false },
    ],
  },
};
