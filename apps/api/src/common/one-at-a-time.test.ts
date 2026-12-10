// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { OneAtATime } from './one-at-a-time.js';

/** A piece of work that notes when it starts and ends, and ends when it is let go. */
function piece(log: string[], name: string, fails = false) {
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  const work = async () => {
    log.push(`${name} starts`);
    await held;
    log.push(`${name} ends`);
    if (fails) throw new Error(`${name} failed`);
    return name;
  };
  return { work, letGo };
}

/** Lets the promises waiting to run take their turn. */
const turns = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('work done one at a time for each key', () => {
  it('starts the work of a key once the work asked before it for that key has ended', async () => {
    const line = new OneAtATime();
    const log: string[] = [];
    const first = piece(log, 'first');
    const second = piece(log, 'second');
    const answers = [line.run('ann', first.work), line.run('ann', second.work)];
    await turns();
    expect(log).toEqual(['first starts']);
    first.letGo();
    await turns();
    expect(log).toEqual(['first starts', 'first ends', 'second starts']);
    second.letGo();
    expect(await Promise.all(answers)).toEqual(['first', 'second']);
  });

  it('does the work of other keys beside it', async () => {
    const line = new OneAtATime();
    const log: string[] = [];
    const ann = piece(log, 'ann');
    const bob = piece(log, 'bob');
    const answers = [line.run('ann', ann.work), line.run('bob', bob.work)];
    await turns();
    expect(log).toEqual(['ann starts', 'bob starts']);
    bob.letGo();
    ann.letGo();
    expect(await Promise.all(answers)).toEqual(['ann', 'bob']);
  });

  it('goes on after a piece of work that failed, which its caller hears of', async () => {
    const line = new OneAtATime();
    const log: string[] = [];
    const failing = piece(log, 'failing', true);
    const after = piece(log, 'after');
    const failed = line.run('ann', failing.work);
    const next = line.run('ann', after.work);
    failing.letGo();
    await expect(failed).rejects.toThrow('failing failed');
    await turns();
    expect(log).toEqual(['failing starts', 'failing ends', 'after starts']);
    after.letGo();
    expect(await next).toBe('after');
  });

  it('forgets a key once its work has ended', async () => {
    const line = new OneAtATime();
    const log: string[] = [];
    const only = piece(log, 'only');
    const answer = line.run('ann', only.work);
    expect(line.waiting).toBe(1);
    only.letGo();
    await answer;
    expect(line.waiting).toBe(0);
  });
});
