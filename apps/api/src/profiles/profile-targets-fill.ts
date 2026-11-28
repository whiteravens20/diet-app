// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { dayIn } from '../weights/weight-days.js';
import { HeldTarget, TARGET_COLUMNS, targetOf } from './profile-targets.js';

/** How many profiles a start reads at a time to follow the way a target is worked out. */
const FOLLOW_PAGE = 500;

/**
 * A profile with no row of what it aimed at, made before such rows were kept, is given one from its first day with
 * what it aims at now, once, when the application starts: its past days keep from then on what they show, whatever
 * later changes the profile or the way a target is worked out. A profile whose last row is no longer what it aims at,
 * the way a target is worked out having changed since, is given one from its account's day: its past days keep what
 * they showed, and the days from then on show what it aims at now. A start that finds neither writes nothing.
 */
@Injectable()
export class ProfileTargetsFill implements OnApplicationBootstrap {
  private readonly logger = new Logger('Profiles');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const filled = await this.fill();
      if (filled > 0)
        this.logger.log(`Wrote down what ${filled} profiles aim at, from their first day.`);
      const followed = await this.follow();
      if (followed > 0)
        this.logger.log(`Wrote down what ${followed} profiles aim at now, from today.`);
    } catch (err) {
      // A start goes on without it: such a profile's past days read it as it stands meanwhile.
      this.logger.error(`Could not write down what profiles aim at: ${String(err)}`);
    }
  }

  /** Gives every profile with no row one from its first day; answers how many it wrote. */
  async fill(): Promise<number> {
    const profiles = await this.prisma.profile.findMany({
      where: { targets: { none: {} } },
      select: { id: true, createdAt: true, ...TARGET_COLUMNS },
    });
    if (profiles.length === 0) return 0;
    const written = await this.prisma.profileTarget.createMany({
      data: profiles.map((profile) => ({
        profileId: profile.id,
        from: new Date(profile.createdAt.toISOString().slice(0, 10)),
        target: targetOf(profile),
      })),
      // Another start, or a profile's own first row written meanwhile, keeps its row.
      skipDuplicates: true,
    });
    return written.count;
  }

  /**
   * Gives every profile whose last row is not what it aims at now a row from its account's day `now` (in its time
   * zone, the server's where it names none), or writes it into that last row where it is from that day or later;
   * answers how many profiles it wrote.
   */
  async follow(now = new Date()): Promise<number> {
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const profiles = await this.prisma.profile.findMany({
        where: { targets: { some: {} } },
        orderBy: { id: 'asc' },
        take: FOLLOW_PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        select: {
          id: true,
          ...TARGET_COLUMNS,
          user: { select: { timeZone: true } },
          targets: {
            orderBy: { from: 'desc' },
            take: 1,
            select: { id: true, from: true, target: true },
          },
        },
      });
      if (profiles.length === 0) return written;
      after = profiles.at(-1)!.id;
      for (const profile of profiles) {
        const last = profile.targets[0]!;
        const target = targetOf(profile);
        if (isDeepStrictEqual(HeldTarget.safeParse(last.target).data, target)) continue;
        const day = dayIn(profile.user.timeZone ?? 'UTC')(now);
        if (last.from.toISOString().slice(0, 10) >= day) {
          await this.prisma.profileTarget.update({ where: { id: last.id }, data: { target } });
        } else {
          await this.prisma.profileTarget.upsert({
            where: { profileId_from: { profileId: profile.id, from: new Date(day) } },
            create: { profileId: profile.id, from: new Date(day), target },
            update: { target },
          });
        }
        written += 1;
      }
    }
  }
}
