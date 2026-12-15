// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AiDataPolicy,
  AiMode,
  AiProviderConfig,
  AiProviderConfigInput,
} from '@diet-app/shared';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { adminAccessOf } from './ai-quota.service.js';
import { openKey, sealKey } from './key-cipher.js';
import {
  assertAllowedOllamaUrl,
  isOperatorOllama,
  OllamaUrlError,
  originOf,
  parseAllowedHosts,
} from './ollama-url.js';

/** A resolved provider config with the decrypted key, for internal use only. */
export interface ResolvedProviderConfig {
  provider: AiProviderConfig['provider'];
  model: string;
  priority: number;
  apiKey: string | null;
  /** A key is stored for this entry but cannot be decrypted; the entry is not usable. */
  keyUnreadable: boolean;
  /** Per-config base URL — Ollama only. Null for other providers. */
  baseUrl: string | null;
  /** Which of OpenRouter's endpoints may serve a request; the other providers ignore it. */
  dataPolicy: AiDataPolicy;
  /** Who set the entry up. An address in a user's entry is checked before it is dialled. */
  owner: 'operator' | 'user';
  /**
   * Who pays for a call through this entry, recorded in `AiUsageLog.mode`:
   * 'admin' is the operator, whose monthly allowances apply; 'byok' is the
   * user. A user's own Ollama entry that points at the operator's instance is
   * the operator's to pay for.
   */
  mode: 'admin' | 'byok';
}

/**
 * Manages per-user (and admin-default) AI provider configuration. API keys are
 * AES-256-GCM encrypted on write and never returned to clients — the public DTO
 * exposes only `hasKey`.
 */
@Injectable()
export class AiKeyService {
  private readonly logger = new Logger(AiKeyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get encKey(): string {
    return this.config.get('AI_KEY_ENCRYPTION_SECRET', { infer: true });
  }

  async list(userId: string): Promise<AiProviderConfig[]> {
    const rows = await this.prisma.aiProviderConfig.findMany({
      where: { userId },
      orderBy: { priority: 'asc' },
    });
    return rows.map((r) => this.toDto(r));
  }

  /**
   * Save an account's configuration of a provider: the first time it is
   * made, afterwards changed. An account has one for each provider, which the
   * database holds to, so two saves that arrive together leave one row. A key
   * that is left out stays as it is.
   */
  async upsert(userId: string, input: AiProviderConfigInput): Promise<AiProviderConfig> {
    // A provider in the cloud is asked with a key: the one entered now, or the
    // one saved before, which a change that leaves the field empty keeps.
    if (
      input.provider !== 'ollama' &&
      !input.apiKey &&
      !(await this.savedKey(userId, input.provider))
    )
      throw keyRequired();
    const encryptedKey = input.apiKey ? sealKey(input.apiKey, this.encKey, userId) : undefined;

    const baseUrl = input.provider === 'ollama' ? (input.baseUrl ?? null) : null;
    // SSRF guard: a persisted Ollama baseUrl is later dialled by the router, so
    // reject a disallowed host at write time rather than on every chat call.
    if (input.provider === 'ollama' && baseUrl) {
      try {
        assertAllowedOllamaUrl(baseUrl, {
          policy: this.config.get('OLLAMA_USER_POLICY', { infer: true }),
          defaultBaseUrl: this.config.get('OLLAMA_BASE_URL', { infer: true }),
          allowedHosts: parseAllowedHosts(this.config.get('OLLAMA_ALLOWED_HOSTS', { infer: true })),
        });
      } catch (err) {
        if (err instanceof OllamaUrlError) {
          throw new BadRequestException({ error: err.code, message: err.message });
        }
        throw err;
      }
    }
    const settings = {
      model: input.model,
      priority: input.priority,
      enabled: input.enabled,
      // The guard let a server alone through; it is kept as its origin, the trailing slash of how it was typed left out.
      baseUrl: baseUrl === null ? null : originOf(baseUrl),
      // Left out, as by a client that does not know it, a new configuration
      // takes the column's default and a saved one keeps what it has.
      ...(input.provider === 'openrouter' && input.dataPolicy
        ? { dataPolicy: input.dataPolicy }
        : {}),
    };
    const row = await this.prisma.aiProviderConfig.upsert({
      where: { userId_provider: { userId, provider: input.provider } },
      create: { userId, provider: input.provider, ...settings, encryptedKey },
      update: { ...settings, ...(encryptedKey !== undefined ? { encryptedKey } : {}) },
    });
    return this.toDto(row);
  }

  /**
   * The key the account saved for a provider, opened, or null when there is
   * none or it can no longer be read. Only for a request to the provider's own
   * address: a caller never sends it anywhere else.
   */
  async savedKey(userId: string, provider: AiProviderConfig['provider']): Promise<string | null> {
    const row = await this.prisma.aiProviderConfig.findUnique({
      where: { userId_provider: { userId, provider } },
      select: { encryptedKey: true },
    });
    if (!row?.encryptedKey) return null;
    const opened = openKey(row.encryptedKey, this.encKey, userId);
    return opened.ok ? opened.key : null;
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!row || row.userId !== userId) {
      throw new NotFoundException({
        error: 'AI_CONFIG_NOT_FOUND',
        message: 'Provider config not found.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.aiProviderConfig.delete({ where: { id } });
      // If this was the user's last BYOK config, flip them back to admin mode
      // — leaving aiMode='byok' with no providers would route every AI call to
      // an empty chain → deterministic fallback on every operation, no signal
      // to the user that their setup is broken. Admin mode is the safe default
      // where the operator lets the account use its provider; AI is off otherwise.
      const remaining = await tx.aiProviderConfig.count({ where: { userId } });
      if (remaining === 0) {
        const account = await tx.user.findUnique({
          where: { id: userId },
          select: { emailVerified: true, operatorAiApprovedAt: true },
        });
        const granted =
          account !== null &&
          adminAccessOf(this.config.get('AI_ADMIN_ACCESS', { infer: true }), account) === 'granted';
        await tx.user.updateMany({
          where: { id: userId, aiMode: 'byok' },
          data: { aiMode: granted ? 'admin' : 'none' },
        });
      }
    });
  }

  /**
   * The failover chain for a user.
   *
   * The chain depends on the user's `aiMode`:
   * - `none`  → empty chain; caller falls back to the deterministic engine.
   * - `byok`  → only the user's own enabled `AiProviderConfig` rows, ordered
   *             by priority. No admin failover.
   * - `admin` → the operator's env-configured default (`AI_DEFAULT_PROVIDER` +
   *             `AI_DEFAULT_MODEL`) as a single-entry chain. The admin keys
   *             come from env (OPENAI_API_KEY / ANTHROPIC_API_KEY / …) or
   *             from an Ollama base URL — no DB row required.
   *
   * The modes never share a failover chain: a mode states the user's intent
   * (privacy / cost / quota), so they are disjoint by design.
   */
  async resolveChain(userId: string, mode: AiMode): Promise<ResolvedProviderConfig[]> {
    if (mode === 'none') return [];
    if (mode === 'byok') {
      const rows = await this.prisma.aiProviderConfig.findMany({
        where: { enabled: true, userId },
        orderBy: { priority: 'asc' },
      });
      const operatorOllama = this.config.get('OLLAMA_BASE_URL', { infer: true });
      return rows.map((r) => {
        // A key that cannot be read does not stop the request: the entry is
        // marked, the router passes over it, and the others are still tried.
        const opened = r.encryptedKey ? openKey(r.encryptedKey, this.encKey, r.userId) : null;
        if (opened && !opened.ok) {
          this.logger.warn(`the ${r.provider} key of user ${userId} cannot be read: ${opened.why}`);
        }
        return {
          provider: r.provider,
          model: r.model,
          priority: r.priority,
          apiKey: opened?.ok ? opened.key : null,
          keyUnreadable: opened !== null && !opened.ok,
          // Read as the server it names: a configuration saved with a path before addresses were held to a server
          // alone is never asked at that path.
          baseUrl: r.provider === 'ollama' && r.baseUrl ? originOf(r.baseUrl) : r.baseUrl,
          dataPolicy: r.dataPolicy,
          owner: 'user' as const,
          mode:
            r.provider === 'ollama' && isOperatorOllama(r.baseUrl ?? operatorOllama, operatorOllama)
              ? ('admin' as const)
              : ('byok' as const),
        };
      });
    }
    return this.adminChainFromEnv();
  }

  private adminChainFromEnv(): ResolvedProviderConfig[] {
    const provider = this.config.get('AI_DEFAULT_PROVIDER', { infer: true });
    const model = this.config.get('AI_DEFAULT_MODEL', { infer: true });
    if (!provider || !model) return [];
    const apiKey =
      provider === 'openai'
        ? this.config.get('OPENAI_API_KEY', { infer: true })
        : provider === 'anthropic'
          ? this.config.get('ANTHROPIC_API_KEY', { infer: true })
          : provider === 'openrouter'
            ? this.config.get('OPENROUTER_API_KEY', { infer: true })
            : null;
    const baseUrl =
      provider === 'ollama' ? (this.config.get('OLLAMA_BASE_URL', { infer: true }) ?? null) : null;
    return [
      {
        provider,
        model,
        priority: 0,
        apiKey: apiKey ?? null,
        keyUnreadable: false,
        baseUrl,
        dataPolicy: this.config.get('AI_ADMIN_DATA_POLICY', { infer: true }),
        owner: 'operator',
        mode: 'admin',
      },
    ];
  }

  private toDto(row: {
    id: string;
    provider: AiProviderConfig['provider'];
    model: string;
    priority: number;
    enabled: boolean;
    userId: string | null;
    encryptedKey: string | null;
    baseUrl: string | null;
    dataPolicy: AiDataPolicy;
  }): AiProviderConfig {
    return {
      id: row.id,
      provider: row.provider,
      model: row.model,
      priority: row.priority,
      enabled: row.enabled,
      hasKey: row.encryptedKey !== null,
      keyUnreadable:
        row.encryptedKey !== null && !openKey(row.encryptedKey, this.encKey, row.userId).ok,
      baseUrl: row.provider === 'ollama' && row.baseUrl ? originOf(row.baseUrl) : row.baseUrl,
      dataPolicy: row.provider === 'openrouter' ? row.dataPolicy : null,
    };
  }
}

/** The refusal of a provider in the cloud with no key to ask it with, where the form puts it: at the key. */
function keyRequired(): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'VALIDATION_FAILED',
    message: 'Request payload failed validation.',
    issues: [{ path: 'apiKey', message: 'AI_API_KEY_REQUIRED', code: 'custom' }],
  });
}
