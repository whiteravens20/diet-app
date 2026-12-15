// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { isIP } from 'node:net';
import { normalizeIp } from '@nestjs/throttler';

/**
 * The client a request is counted against, as far as its address says who
 * that is.
 *
 * An IPv4 address is one client, also when it arrives written as IPv6
 * (`::ffff:203.0.113.7`). An IPv6 client is its /64 network: one machine is
 * handed that many addresses, and counted one by one it would be a new client
 * with every request. Whatever is not an address is one client, `unknown`:
 * behind a proxy that is set up wrongly anything can arrive in its place, and
 * none of it is kept or logged.
 */
export function countedAddress(address: unknown): string {
  // A zone (`fe80::1%eth0`) says which interface, not which client.
  if (typeof address !== 'string' || isIP(address.split('%')[0]!) === 0) return 'unknown';
  return normalizeIp(address);
}

/** How many times a client's allowance its network has (`countedNetwork`). */
export const NETWORK_SHARE = 3;

/**
 * The network a client is counted in as well, at `NETWORK_SHARE` times the
 * allowance of the client: the /56 of an IPv6 client. A provider hands a
 * household, or a rented server, a /56 or more, so that one sender holds its
 * 256 networks of /64; counted by the /64 alone they would be 256 allowances.
 * Null for every other client (an IPv4 address, the loopback, `unknown`),
 * which is counted as itself alone.
 */
export function countedNetwork(address: unknown): string | null {
  return countedAddress(address).endsWith('/64') ? normalizeIp(address as string, 56) : null;
}
