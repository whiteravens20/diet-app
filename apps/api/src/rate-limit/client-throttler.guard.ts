// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerException,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { ACCOUNT_AUDIENCE, TOKEN_ALGORITHM } from '../auth/token-kinds.js';
import type { Env } from '../config/env.js';
import { parseTrustProxy } from '../config/trust-proxy.js';
import { addressGiven } from './web-server.js';
import { countedAddress, countedNetwork, NETWORK_SHARE } from './client-address.js';
import { REQUEST_WEIGHT, type RequestWeight } from './request-weight.js';
import { CREDENTIAL_COUNTS, type CredentialCount } from './trackers.js';

const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * The limiter in front of every route, and whom it counts a request against.
 *
 * Every request is counted against its sender: the signed-in user when it
 * carries a valid access token, otherwise the client's address, and for an
 * IPv6 client its /56 as well, at three times the sender's allowance
 * (`countedNetwork`). A route that
 * tries a credential is counted by that credential on top (see `trackers.ts`:
 * the account and the address together for a sign-in, the token for a
 * refresh), so that guessing at one account uses up nobody else's tries.
 *
 * An address says who the sender is only as far as `TRUST_PROXY` lets it be
 * known, or as the bundled web server says whose connection it accepted, where
 * that is a public address (`web-server.ts`). Behind a proxy that `TRUST_PROXY`
 * does not name it is the same for everybody, and what is counted against it
 * is one allowance for the whole instance. On a route that tries a credential that would let a
 * handful of requests keep every user out, so there the address is counted
 * only once it is known to be the sender's.
 */
@Injectable()
export class ClientThrottlerGuard extends ThrottlerGuard {
  private readonly refusals = new Logger('RateLimit');
  private readonly tokens: JwtService;
  /** Whether the address of a request is its sender's: the operator said which proxies write it. */
  private readonly addressKnown: boolean;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService<Env, true>,
    private readonly modules: ModuleRef,
  ) {
    super(options, storage, reflector);
    this.tokens = new JwtService({ secret: config.get('JWT_ACCESS_SECRET', { infer: true }) });
    this.addressKnown = parseTrustProxy(config.get('TRUST_PROXY', { infer: true })) !== false;
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = this.signedInUser(req);
    return user ? `user:${user}` : `addr:${countedAddress(req.ip)}`;
  }

  /**
   * Count one request against its sender, and a route that tries a
   * credential (`@TriesCredential`) by each thing it names as well, in that
   * order. Whichever runs out first refuses the request.
   */
  protected override async handleRequest(request: ThrottlerRequest): Promise<boolean> {
    const { context } = request;
    const counts = this.reflector.getAllAndOverride<CredentialCount[] | undefined>(
      CREDENTIAL_COUNTS,
      [context.getHandler(), context.getClass()],
    );
    const weigh = this.reflector.getAllAndOverride<RequestWeight | undefined>(REQUEST_WEIGHT, [
      context.getHandler(),
      context.getClass(),
    ]);
    const { req } = this.getRequestResponse(context);
    const sender = await request.getTracker(req, context);
    const network = sender.startsWith('addr:') ? countedNetwork(req.ip) : null;
    // The sender's network first and the sender last: the answer's headers say what the sender has left.
    const countSender = async (): Promise<void> => {
      if (network)
        await super.handleRequest({
          ...request,
          limit: request.limit * NETWORK_SHARE,
          getTracker: () => `net:${network}`,
        });
      await super.handleRequest({ ...request, getTracker: () => sender });
    };
    if (!counts) {
      // A request that is the work of several (`@CountsAs`) is counted as many times: the last count over the limit refuses it.
      const times = weigh ? Math.max(1, Math.floor(weigh(req))) : 1;
      for (let count = 0; count < times; count += 1) await countSender();
      return true;
    }

    // Not an address that everybody behind the proxy shares: see above.
    if (this.addressKnown || addressGiven(req) || sender.startsWith('user:')) await countSender();
    for (const count of counts) {
      try {
        await super.handleRequest({
          ...request,
          limit: count.limit,
          ttl: count.ttl,
          blockDuration: count.ttl,
          getTracker: count.by,
        });
      } catch (err) {
        if (count.usedUp && err instanceof ThrottlerException) this.tell(count.usedUp, req);
        throw err;
      }
    }
    return true;
  }

  /** Tell `told` of a request a count refused; what it does is never in the way of the refusal. */
  private tell(told: NonNullable<CredentialCount['usedUp']>, req: Record<string, unknown>): void {
    try {
      this.modules.get(told, { strict: false }).usedUp(req);
    } catch (err) {
      this.refusals.error(`what a refused count tells was not told: ${String(err)}`);
    }
  }

  /**
   * The user a request is signed in as, from its access token alone: the
   * token is read as the access-token guard reads it (`auth/jwt.strategy.ts`:
   * signed in the one way, made for an account, not expired, naming a user
   * and a session), but the database is not asked. This runs before the
   * route's own guard, which decides whether the request is let in; here the
   * token only says whose allowance the request counts against, and a token
   * that does not verify counts against the address.
   */
  private signedInUser(req: Record<string, unknown>): string | null {
    const header = (req.headers as Record<string, string | undefined> | undefined)?.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    try {
      const payload = this.tokens.verify<{ sub?: unknown; sid?: unknown }>(header.slice(7), {
        algorithms: [TOKEN_ALGORITHM],
        audience: ACCOUNT_AUDIENCE,
      });
      return named(payload.sub) && named(payload.sid) ? payload.sub : null;
    } catch {
      return null;
    }
  }
}
