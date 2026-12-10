// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Work done one at a time for each key (an account), in the order it was asked for: a piece of work starts once the
 * ones asked before it for the same key have ended, however they ended; the work of other keys goes on beside it. Held
 * in this process: an instance that runs several holds a line in each.
 */
export class OneAtATime {
  /** By the key, the end of the last piece of work asked for it, whatever its outcome. */
  private readonly lines = new Map<string, Promise<void>>();

  /** `work`, once what was asked before it for `key` has ended: its answer, or what it threw. */
  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.lines.get(key) ?? Promise.resolve();
    const done = before.then(work);
    const ended = done.then(
      () => undefined,
      () => undefined,
    );
    this.lines.set(key, ended);
    try {
      return await done;
    } finally {
      // The line of a key that waits for nothing more is forgotten.
      if (this.lines.get(key) === ended) this.lines.delete(key);
    }
  }

  /** How many keys have work under way or waiting: none once all of it has ended. */
  get waiting(): number {
    return this.lines.size;
  }
}
