// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { MutationCache, QueryClient, type Query } from '@tanstack/react-query';
import { pressOver } from './press';

/** What is read is shown again for this long without being asked for. */
const FRESH_FOR_MS = 30_000;

/** Whether a read goes by a time of its own (`meta: { ownTime: true }`), whatever is changed: the settings of the instance. */
const hasItsOwnTime = (query: Query): boolean => query.meta?.ownTime === true;

/**
 * What a browser keeps of the account while its pages are gone through. A change of one thing shows in others: a meal
 * of a plan in the shopping lists, the diary, the week and the other person's plan. So once a change was sent, whatever
 * came of it, everything kept is read again where it is shown next. The page that made the change reads again at once
 * what it shows itself.
 */
export function makeQueryClient(): QueryClient {
  const readAgainNext = (): void => {
    void client.invalidateQueries({
      refetchType: 'none',
      predicate: (query) => !hasItsOwnTime(query),
    });
  };
  const client = new QueryClient({
    mutationCache: new MutationCache({ onSuccess: readAgainNext, onError: readAgainNext }),
    // A request is sent whatever the browser says of its network: it is the request that finds
    // out, and one that gets no answer says that the server cannot be reached. Held back until
    // the network returns, a read would show a page that waits for ever, and a change would be
    // sent later without anybody having asked for it then.
    defaultOptions: {
      queries: {
        staleTime: FRESH_FOR_MS,
        retry: 1,
        networkMode: 'always',
        // Every read goes through here. What it brings may move the page, and no button moves away under a press.
        persister: async (read, context) => {
          try {
            return await read(context);
          } finally {
            await pressOver();
          }
        },
      },
      mutations: { networkMode: 'always' },
    },
  });
  return client;
}
