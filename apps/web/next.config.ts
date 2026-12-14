// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';
import { SECURITY_HEADERS } from './src/lib/security-headers';

// The texts are compiled when the application is built: the pages hand them to the browser ready to be formatted,
// and the browser loads no parser of ICU messages.
const withNextIntl = createNextIntlPlugin({
  requestConfig: './src/i18n/request.ts',
  experimental: {
    messages: { path: './messages', format: 'json', locales: ['en', 'pl'], precompile: true },
  },
});

// Where the browser-facing `/api/*` path is proxied to. Server-to-server, so
// this is the API's internal address (the `api` service in Docker, or
// localhost for `npm run dev`) — never the public URL. Resolved at build time.
const API_PROXY_URL = process.env.API_PROXY_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  // Standalone output → minimal production Docker image.
  output: 'standalone',
  reactStrictMode: true,
  // An answer does not say what serves it.
  poweredByHeader: false,
  // Keep `next dev` from generating files in the repository.
  agentRules: false,
  // Transpile the shared contract package (it ships as TypeScript-built ESM).
  transpilePackages: ['@diet-app/shared'],
  // Proxy `/api/*` to the backend so the browser only ever talks to its own
  // origin — no CORS, and the stack works via localhost, 127.0.0.1, a LAN IP
  // or a domain without reconfiguration.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_PROXY_URL}/api/:path*` }];
  },
  experimental: {
    // How long the proxy above waits for the API. The API allows itself up to
    // 60 s for a model to answer; at the default of 30 s the proxy would give
    // up first and the browser would get a bare 500 in place of the API's own
    // answer.
    proxyTimeout: 90_000,
  },
  // The security headers that are the same for every response. The content
  // security policy and the headers of an https instance are set for each
  // page by src/proxy.ts. See src/lib/security-headers.ts.
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS.map((h) => ({ ...h })) }];
  },
};

export default withNextIntl(config);
