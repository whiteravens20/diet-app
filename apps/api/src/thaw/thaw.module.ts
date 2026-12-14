// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Module } from '@nestjs/common';
import { ThawController } from './thaw.controller.js';
import { ThawService } from './thaw.service.js';

@Module({ controllers: [ThawController], providers: [ThawService] })
export class ThawModule {}
