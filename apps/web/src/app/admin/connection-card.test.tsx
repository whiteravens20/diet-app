// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type AdminConnection } from '@/lib/admin-api';
import { wholeText } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { ConnectionCard } from './connection-card';

const text = messages.admin.connection;

/** A visitor seen through one proxy, which the API is told of. */
const BEHIND_ONE: AdminConnection = {
  clientAddress: '203.0.113.7',
  peerAddress: '172.18.0.4',
  forwardedFor: '203.0.113.7',
  forwardedHops: 1,
  trustProxy: 1,
  countedAsProxy: false,
  overTrusted: false,
};

const shown = async (connection: Partial<AdminConnection> = {}) => {
  vi.spyOn(adminApi, 'connection').mockResolvedValue({ ...BEHIND_ONE, ...connection });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ConnectionCard />
    </NextIntlClientProvider>,
  );
  await screen.findByText(text.clientAddress);
};

/** What the card says beside a label of its list. */
const beside = (label: string) => screen.getByText(label).nextElementSibling;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the connection of the administrator, as the API sees it', () => {
  it('is said with the address a request is counted against, and with no warning where all is well', async () => {
    await shown();

    expect(beside(text.clientAddress)).toHaveTextContent(/^203\.0\.113\.7/);
    expect(beside(text.peerAddress)).toHaveTextContent(/^172\.18\.0\.4$/);
    expect(beside(text.forwardedFor)).toHaveTextContent(/^203\.0\.113\.7$/);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each<[string, AdminConnection['trustProxy'], string]>([
    ['none', false, 'off'],
    ['one', 1, '1 proxy'],
    ['some', 2, '2 proxies'],
    ['those of its list', ['10.0.0.2', '10.0.0.0/24'], '10.0.0.2, 10.0.0.0/24'],
  ])('says which proxies are trusted: %s', async (_which, trustProxy, said) => {
    await shown({ trustProxy });

    expect(screen.getByText(wholeText(said))).toBe(beside(text.trustProxy));
  });

  it('says what is not known of it rather than nothing', async () => {
    await shown({ clientAddress: null, peerAddress: null, forwardedFor: null, forwardedHops: 0 });

    expect(beside(text.clientAddress)).toHaveTextContent(/^—/);
    expect(beside(text.peerAddress)).toHaveTextContent(/^—$/);
    expect(beside(text.forwardedFor)).toHaveTextContent(text.notSent);
  });

  it.each([
    [
      'a proxy is taken for the client of every visitor',
      { trustProxy: false, countedAsProxy: true, clientAddress: '172.18.0.4' } as const,
      text.countedAsProxy,
    ],
    [
      'more proxies are trusted than wrote the address, with how many did',
      { trustProxy: 3, overTrusted: true, forwardedHops: 2 },
      text.overTrusted.replaceAll('{passed}', '2'),
    ],
    [
      'a proxy is trusted and none was passed',
      { overTrusted: true, forwardedFor: null, forwardedHops: 0 },
      text.overTrustedDirect,
    ],
  ])('warns where %s', async (_what, connection, warning) => {
    await shown(connection);

    expect(screen.getByRole('status')).toHaveTextContent(warning);
  });
});
