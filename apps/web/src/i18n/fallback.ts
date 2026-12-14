// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** The texts of a language, nested by the parts of their keys. */
export type Messages = { [key: string]: string | Messages };

/**
 * The texts of a language with the English ones under them: a key the language
 * lacks is shown in English, at whatever depth it is, and never as the key itself.
 * A text the language has stands as it is.
 */
export function withEnglishUnder(english: Messages, own: Messages): Messages {
  const merged: Messages = { ...english };
  for (const [key, text] of Object.entries(own)) {
    const under = merged[key];
    // A text compiled at build time is an array: a text, not a namespace.
    const namespace = (value: unknown): value is Messages =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    merged[key] = namespace(text) && namespace(under) ? withEnglishUnder(under, text) : text;
  }
  return merged;
}
