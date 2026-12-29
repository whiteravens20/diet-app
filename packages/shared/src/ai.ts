// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import { AiProvider } from './enums.js';

/** A provider's key, the address of a provider's server and the name of a model: none longer than any provider's are. */
const apiKey = z.string().min(1).max(500);
const baseUrl = z.string().url().max(500);
const model = z.string().min(1).max(200);

/**
 * Which of OpenRouter's endpoints may serve a request, by what they do with
 * its data: any of them, only those that do not train on it (they may still
 * keep it), or only those that keep none. `any` adds no rule of the
 * application's own; the OpenRouter account's settings still apply. A request
 * no endpoint of the model serves is refused, and the built-in engine answers.
 * The operator chooses it for the instance's key (`AI_ADMIN_DATA_POLICY`), a
 * person for their own OpenRouter key; no other provider has the choice.
 */
export const AiDataPolicy = z.enum(['any', 'no_training', 'no_retention']);
export type AiDataPolicy = z.infer<typeof AiDataPolicy>;

/**
 * An account's configuration of an AI provider, as it is saved. The key is
 * **write-only**: it is encrypted at rest and never returned, and the API says
 * only whether there is one (`hasKey`).
 */
export const AiProviderConfigInput = z
  .object({
    provider: AiProvider,
    /**
     * Plaintext key on the way in; encrypted server-side immediately. Left
     * out, a saved configuration keeps the key it has; a new configuration of
     * a provider other than Ollama is refused without one
     * (`AI_API_KEY_REQUIRED` at `apiKey`), and so is a change of one whose
     * saved key can no longer be read.
     */
    apiKey: apiKey.optional(),
    /** Per-config Ollama host. Required when provider = ollama. */
    baseUrl: baseUrl.optional(),
    /**
     * OpenRouter only; ignored for the others. Left out, a new configuration
     * takes `no_training` and a saved one keeps what it has.
     */
    dataPolicy: AiDataPolicy.optional(),
    model,
    /** Lower number = tried first in the failover chain. */
    priority: z.number().int().min(0).max(100).default(0),
    enabled: z.boolean().default(true),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.provider === 'ollama' && !cfg.baseUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseUrl'],
        message: 'AI_BASE_URL_REQUIRED',
      });
    }
  });
export type AiProviderConfigInput = z.infer<typeof AiProviderConfigInput>;

/** AI provider config as returned by the API — never includes the key. */
export const AiProviderConfig = z.object({
  id: z.string().uuid(),
  provider: AiProvider,
  model: z.string(),
  priority: z.number().int(),
  enabled: z.boolean(),
  hasKey: z.boolean(),
  /**
   * True when a key is stored but can no longer be decrypted (the instance's
   * encryption secret changed, or the stored value is damaged). The provider
   * is skipped until the key is entered again.
   */
  keyUnreadable: z.boolean(),
  /** Per-config base URL (Ollama only). Null for other providers. */
  baseUrl: z.string().nullable(),
  /** Which endpoints may serve a request (OpenRouter only). Null for other providers. */
  dataPolicy: AiDataPolicy.nullable(),
});
export type AiProviderConfig = z.infer<typeof AiProviderConfig>;

/**
 * Why the deterministic engine had to take over. Populated only when
 * `usedDeterministicFallback === true`. The UI maps these codes to a
 * localised "AI unavailable" toast/badge so the user knows the result came
 * from the engine and not from a model.
 *
 * - `quota_exhausted`     — `aiMode='admin'` user hit the monthly quota.
 * - `instance_quota_exhausted` — the operator's provider has served as many
 *                           calls as the instance allows in a month; it is
 *                           closed to every user until calls age out.
 * - `no_provider`         — `aiMode='none'`, or `byok` with no enabled
 *                           config, or `admin` with no configured admin
 *                           default (the operator didn't set
 *                           `AI_DEFAULT_PROVIDER`).
 * - `all_providers_failed`— every provider in the chain errored in a way none
 *                           of the reasons below names: no answer, an error of
 *                           the provider's own server. Details in
 *                           `failoverChain`.
 * - `data_policy_refused` — OpenRouter refused a request of the user's own
 *                           key: no endpoint of the model meets the choice
 *                           of endpoints the key's entry made, or the
 *                           privacy settings of the user's OpenRouter
 *                           account. The user can change either, or the
 *                           model. Said before a timeout of another provider
 *                           of the chain: it does not pass by itself.
 * - `instance_data_policy_refused` — the same refusal of a request of the
 *                           operator's provider, under `AI_ADMIN_DATA_POLICY`
 *                           or the operator's OpenRouter account: the user
 *                           can change nothing of it.
 * - `key_refused`         — the provider refused the user's own key: wrong,
 *                           revoked or expired. It has to be checked, or
 *                           entered anew.
 * - `no_credits`          — the account behind the user's own key has no
 *                           credits left, or reached a limit of its spending.
 * - `request_refused`     — the provider refused the request of the user's own
 *                           key as it is: the model's name, a permission or a
 *                           setting of the account at the provider.
 * - `instance_provider_refused` — any of those three refusals of a request of
 *                           the operator's provider: the operator's to settle,
 *                           the user can change nothing of it.
 * - `no_retention_busy`   — the model is overloaded for now at the providers
 *                           that keep no data, the only ones the user's own
 *                           OpenRouter entry allows; allowing those that do
 *                           not train on the data gives more of them.
 * - `provider_busy`       — the model or its provider is overloaded or down
 *                           for now: the same request may pass later.
 * - `provider_timeout`    — at least one provider's request was aborted on
 *                           the client-side deadline (default 60s). Distinct
 *                           from `all_providers_failed` so the UI can surface
 *                           an actionable "your model is too slow, try a
 *                           smaller model or a cloud provider" hint instead
 *                           of a generic "didn't respond".
 * - `key_unreadable`      — the user's saved provider key can no longer be
 *                           decrypted, and no other provider answered. It
 *                           has to be entered again.
 * - `invalid_output`      — a provider answered, but not with something the
 *                           application could use (no JSON, the wrong shape,
 *                           an id that was not on offer). `provider` and
 *                           `model` name who answered.
 * - `not_permitted`       — the operator does not let this account use its
 *                           provider now (`AI_ADMIN_ACCESS`): the address is
 *                           not confirmed, or the account is not approved.
 * - `new_accounts_quota_exhausted` — the account is new, and the new accounts
 *                           together have used their part of the instance's
 *                           allowance; it is the account's own once it is no
 *                           longer new.
 */
export const AiFallbackReason = z.enum([
  'quota_exhausted',
  'instance_quota_exhausted',
  'new_accounts_quota_exhausted',
  'not_permitted',
  'no_provider',
  'all_providers_failed',
  'data_policy_refused',
  'instance_data_policy_refused',
  'key_refused',
  'no_credits',
  'request_refused',
  'instance_provider_refused',
  'no_retention_busy',
  'provider_busy',
  'provider_timeout',
  'key_unreadable',
  'invalid_output',
]);
export type AiFallbackReason = z.infer<typeof AiFallbackReason>;

/**
 * How an AI-assisted result was produced: who answered, and whether the model
 * or the engine made the choice. Attached to every such response so the UI can
 * say so.
 */
export const AiGenerationMeta = z.object({
  /** The provider that answered, or null when none did. */
  provider: AiProvider.nullable(),
  model: z.string().nullable(),
  /** Ordered list of providers that failed before this one succeeded. */
  failoverChain: z.array(AiProvider),
  /** True when the deterministic engine made the choice, not a model. */
  usedDeterministicFallback: z.boolean(),
  /** Why the engine decided. Null when `usedDeterministicFallback === false`. */
  fallbackReason: AiFallbackReason.nullable(),
  /**
   * The model's own one-sentence explanation of its choice, as plain text.
   * Null when the engine decided or the model gave none.
   */
  reason: z.string().max(200).nullable(),
});
export type AiGenerationMeta = z.infer<typeof AiGenerationMeta>;

/**
 * A note that a model made a pick: which one, for what, and why. The API
 * signs it and hands it out with the pick, before anything is written; the
 * request that then takes the pick hands it back, and what is written says
 * that a model chose it. A client cannot write one, and a note is good for
 * the one pick it was made for. Opaque: a client passes it on unread.
 */
export const ModelPickNote = z.string().min(1).max(2048);
export type ModelPickNote = z.infer<typeof ModelPickNote>;

/**
 * Who the operator lets use its provider (`AI_ADMIN_ACCESS`): every account,
 * the accounts whose address is confirmed, or the accounts the operator
 * approved in the admin panel.
 */
export const OperatorAiAccess = z.enum(['everyone', 'confirmed', 'approved']);
export type OperatorAiAccess = z.infer<typeof OperatorAiAccess>;

/**
 * Whether an account may use the operator's provider now: `granted`, or what
 * it lacks for it under `AI_ADMIN_ACCESS`, a confirmed address or the
 * operator's approval.
 */
export const AdminAiAccess = z.enum(['granted', 'email_unconfirmed', 'not_approved']);
export type AdminAiAccess = z.infer<typeof AdminAiAccess>;

/**
 * Snapshot of the caller's AI routing state. The app-shell chip and the
 * Settings AI card both render from this. `providerConfigured` flags whether
 * the operator has set `AI_DEFAULT_PROVIDER` — when false the `admin` mode
 * option is hidden in the UI.
 */
export const AiQuotaStatus = z.object({
  mode: z.enum(['none', 'admin', 'byok']),
  /**
   * Operator's env-configured monthly call cap (`AI_ADMIN_USER_MONTHLY_LIMIT`).
   * Returned regardless of the caller's mode so the Settings UI can gate the
   * `admin` option on it; `0` means admin mode is disabled instance-wide.
   */
  limit: z.number().int().nonnegative(),
  /** Calls in the trailing 30-day window. Only meaningful for `admin`. */
  used: z.number().int().nonnegative(),
  /**
   * Calls the caller can still make: `limit - used`, clamped at 0, and 0 while
   * `instanceLimitReached`, while the account is new and
   * `newAccountsLimitReached`, or while `adminAccess` is not `granted`.
   * `null` when no quota applies to the caller.
   */
  remaining: z.number().int().nonnegative().nullable(),
  /**
   * ISO timestamp of when a place comes free again: the oldest call counted
   * against the limit that binds (the caller's own, or the instance's while
   * `instanceLimitReached`) drops out of the rolling window, or, for a new
   * account while the new accounts' part is used up, `newUntil`. Null when
   * nothing is counted or quota does not apply.
   */
  resetAt: z.string().datetime().nullable(),
  /**
   * True when all users together have used what the instance allows on the
   * operator's provider (`AI_ADMIN_INSTANCE_MONTHLY_LIMIT`), whatever is left
   * of the caller's own allowance.
   */
  instanceLimitReached: z.boolean(),
  /** Whether `AI_DEFAULT_PROVIDER` is set (gates the `admin` mode option). */
  adminProviderConfigured: z.boolean(),
  /** Whether the account may use the operator's provider, whatever its mode: the `admin` option is offered only when it is `granted`. */
  adminAccess: AdminAiAccess,
  /**
   * Until when the account is new: the accounts younger than
   * `AI_ADMIN_NEW_ACCOUNT_DAYS` share a part of the instance's allowance
   * (`AI_ADMIN_NEW_ACCOUNTS_PERCENT`). Null for an account that is not new.
   */
  newUntil: z.string().datetime().nullable(),
  /** True when the new accounts together have used their part of the instance's allowance. */
  newAccountsLimitReached: z.boolean(),
});
export type AiQuotaStatus = z.infer<typeof AiQuotaStatus>;

/**
 * Test-connection probe. Hits the provider's models-list endpoint without
 * persisting the credential — the UI calls this from the BYOK form before
 * saving so the user can confirm the key works (and pick a model from the
 * returned list).
 */
export const AiTestConnectionRequest = z.object({
  provider: AiProvider,
  /**
   * OpenAI / Anthropic / OpenRouter; ignored for Ollama. Left out, the key the
   * account saved for the provider is tested, sent only to the provider's own
   * address.
   */
  apiKey: apiKey.optional(),
  /** Required for Ollama; ignored for the cloud providers. */
  baseUrl: baseUrl.optional(),
  /** OpenRouter only, with the choice of no retention: the model whose providers that keep no data are named. */
  model: model.optional(),
  /**
   * OpenRouter only: the choice of the endpoints the entry makes. With
   * `no_retention` and a model, the answer names the providers of the model
   * that keep no data.
   */
  dataPolicy: AiDataPolicy.optional(),
});
export type AiTestConnectionRequest = z.infer<typeof AiTestConnectionRequest>;

export const AiTestConnectionResponse = z.object({
  ok: z.boolean(),
  /** Sorted list of model ids the provider returned. */
  models: z.array(z.string()),
  /**
   * Why there was no connection when `ok === false`: the provider's own words, or what the network said, in no language
   * of the application. A client says what they are before them.
   */
  error: z.string().nullable(),
  /**
   * The providers of the model that keep no data, by name, as OpenRouter's
   * public list of them has it: answered for OpenRouter with the choice of no
   * retention and a model, whatever the key; null otherwise, or when the list
   * could not be read. Empty when the model has none: OpenRouter refuses every
   * request under that choice then, and with one the model has nobody to
   * stand in when that provider is overloaded.
   */
  noRetentionProviders: z.array(z.string()).nullable(),
});
export type AiTestConnectionResponse = z.infer<typeof AiTestConnectionResponse>;
