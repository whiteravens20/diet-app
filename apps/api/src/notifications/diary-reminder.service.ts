// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { NotificationType, type DiaryReminderPayload } from '@diet-app/shared';
import { holdProfile } from '../common/hold.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { localClock } from './local-clock.js';

/**
 * The scan that reminds a profile in the evening to write its day down (`diary_reminder`), run by the worker every
 * hour. From the hour the profile chose (`Profile.diaryReminderHour`) by its account's clock, a profile that switched
 * the reminder on is reminded once of a day with nothing in its diary and no meal of a plan marked eaten: who wrote
 * something is not reminded. A profile whose account's clients sent no time zone is not reminded at all. Two scans at
 * once remind it once between them; the day written closes its reminder still unread (`readDiaryReminder`).
 */
@Injectable()
export class DiaryReminderService {
  private readonly logger = new Logger('DiaryReminderService');

  constructor(private readonly prisma: PrismaService) {}

  /** One pass. Returns the number of reminders made. */
  async scan(now: Date = new Date()): Promise<number> {
    const profiles = await this.prisma.profile.findMany({
      where: { diaryReminders: true, user: { timeZone: { not: null } } },
      select: { id: true, diaryReminderHour: true, user: { select: { timeZone: true } } },
    });
    let made = 0;
    for (const profile of profiles) {
      try {
        const clock = localClock(now, profile.user.timeZone!);
        if (clock.hour < profile.diaryReminderHour) continue;
        if (await this.remind(profile.id, clock.day, now)) made += 1;
      } catch (err) {
        this.logger.warn(
          `The diary reminder of profile ${profile.id} was not made: ${(err as Error).message}`,
        );
      }
    }
    if (made > 0) this.logger.log(`Made ${made} diary_reminder notification(s)`);
    return made;
  }

  /** Remind a profile once of [day], where nothing is written for it and no meal of a plan was eaten on it. */
  private remind(profileId: string, day: string, now: Date): Promise<boolean> {
    const payload: DiaryReminderPayload = { day };
    const date = new Date(day);
    return this.prisma.$transaction(async (tx) => {
      // The profile's row is the lock two scans take turns at.
      await holdProfile(tx, profileId);
      const made = await tx.notification.count({
        where: {
          profileId,
          type: NotificationType.enum.diary_reminder,
          payload: { path: ['day'], equals: day },
        },
      });
      if (made > 0) return false;
      const written = await tx.diaryEntry.count({ where: { profileId, date } });
      if (written > 0) return false;
      const eaten = await tx.plannedMeal.count({
        where: { eatenAt: { not: null }, day: { date, plan: { profileId } } },
      });
      if (eaten > 0) return false;
      await tx.notification.create({
        data: { profileId, type: NotificationType.enum.diary_reminder, payload, createdAt: now },
      });
      return true;
    });
  }
}

/** The day [day] of the profile is being written: its reminder still unread is read now. */
export function readDiaryReminder(
  db: Pick<Prisma.TransactionClient, 'notification'>,
  profileId: string,
  day: string,
): Promise<Prisma.BatchPayload> {
  return db.notification.updateMany({
    where: {
      profileId,
      type: NotificationType.enum.diary_reminder,
      readAt: null,
      payload: { path: ['day'], equals: day },
    },
    data: { readAt: new Date() },
  });
}
