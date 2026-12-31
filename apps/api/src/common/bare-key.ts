// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The key to a service, such as an AI provider's, as somebody typed it, without the blanks, the line breaks and the signs
 * nobody sees that it was copied with: no such key has one, and a request cannot carry them all.
 */
export const bareKey = (typed: string): string => typed.replace(/[\s\p{C}]+/gu, '');
