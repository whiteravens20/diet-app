// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { OneAtATime } from '../common/one-at-a-time.js';

/**
 * The offers of a change of a plan asked of this process (another recipe for a meal, another way to fill a day, a pack
 * used up), one at a time for each account, with a model's or without. Such an offer makes the change and takes it back
 * (`tryPlans`), and holds the plan meanwhile: a burst of offers from one account takes the process and the database as
 * one offer at a time does, and other accounts are answered between them.
 */
@Injectable()
export class OffersInTurn extends OneAtATime {}
