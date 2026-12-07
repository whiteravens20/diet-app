// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AdminSessionGuard } from '../admin-session.guard.js';
import { InstanceFilesModule } from '../drafts/ship/instance-files.module.js';
import { LibraryRecipesController } from './library-recipes.controller.js';
import { LibraryRecipesService } from './library-recipes.service.js';

/** The recipes of the instance's own library, which the administrator reads and changes. */
@Module({
  imports: [PrismaModule, InstanceFilesModule],
  controllers: [LibraryRecipesController],
  providers: [AdminSessionGuard, LibraryRecipesService],
})
export class LibraryModule {}
