// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve as resolvePath } from 'node:path';
import type { InstanceDataState, InstanceMirror } from '@diet-app/shared';
import { PACKAGE_VERSION } from '../../../app-config/package-version.js';
import type { Env } from '../../../config/env.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { resolveDataDir } from '../../seed/data-hash.js';
import { readInstanceDirectory } from './instance-directory.js';
import {
  exportInstanceData,
  manifestWrittenAt,
  readableBy,
  readManifest,
  waitingOf,
  type Removed,
} from './instance-export.js';
import { instanceDataWritable, restoreInstanceData, type RestoreResult } from './restore.js';
import { readMirror } from './mirror-report.js';

/** What writing the instance's files did: the files written, or why there are none. */
export interface FilesWritten {
  written: string[];
  /** `files-unreadable`, or what the file system said. What was done in the database stands. */
  error?: string;
}

/**
 * The instance's own files: written from its database after whatever changes
 * what they hold (`instance-export.ts`), read back by a restore, and described
 * to the panel. The version of the application they carry is the version of
 * its package, which says what shape they are in; `APP_VERSION` is a label.
 */
@Injectable()
export class InstanceFilesService {
  private readonly logger = new Logger(InstanceFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** The instance's data directory. */
  get dir(): string {
    const raw = this.config.get('INSTANCE_DATA_DIR', { infer: true }) ?? 'instance-data';
    return resolvePath(process.cwd(), raw);
  }

  /**
   * Write the files from the database, with what they hold and it does not
   * left in them, but for what the instance has just `removed`. A failure is
   * reported, never thrown.
   */
  async write(removed?: Removed): Promise<FilesWritten> {
    try {
      const done = await exportInstanceData(
        this.prisma,
        this.dir,
        PACKAGE_VERSION,
        resolveDataDir(),
        removed,
      );
      if (done.unreadable.length > 0) {
        this.logger.warn(
          `The instance's files were not written, as what cannot be read there would be lost: ${done.unreadable.join(', ')}`,
        );
        return { written: [], error: 'files-unreadable' };
      }
      return { written: done.written };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`The instance's files were not written: ${message}`);
      return { written: [], error: message };
    }
  }

  /** What the directory holds, which version wrote it, and how much of it the database does not have. */
  async state(): Promise<InstanceDataState> {
    const held = readInstanceDirectory(this.dir);
    const waiting = await waitingOf(this.prisma, held);
    return {
      writable: instanceDataWritable(this.dir),
      recipeFiles: held.recipeFiles.length,
      recipes: held.recipes.length,
      names: Object.keys(held.names).length,
      products: held.products.length,
      version: readManifest(this.dir)?.version ?? null,
      waiting: {
        recipes: waiting.recipes.length,
        names: Object.keys(waiting.names).length,
        products: waiting.products.length,
      },
      unreadable: held.unreadable.map((entry) => entry.file),
    };
  }

  /** The copy of the files in a git repository, as the `mirror` service last reported it. */
  mirror(): InstanceMirror {
    const raw = this.config.get('MIRROR_REPORT_DIR', { infer: true }) ?? 'mirror-report';
    return readMirror(resolvePath(process.cwd(), raw), manifestWrittenAt(this.dir), new Date());
  }

  /**
   * Read the files back into the database, then write them again from it.
   * Files a newer version wrote are refused (409 `INSTANCE_DATA_NEWER`): this
   * version may not know what they hold.
   */
  async restore(): Promise<RestoreResult> {
    const manifest = readManifest(this.dir);
    if (manifest && !readableBy(PACKAGE_VERSION, manifest.version)) {
      throw new ConflictException({
        error: 'INSTANCE_DATA_NEWER',
        message: `The files were written by version ${manifest.version} of the application, newer than this one (${PACKAGE_VERSION}).`,
        details: { files: manifest.version, app: PACKAGE_VERSION },
      });
    }
    const result = await restoreInstanceData(this.prisma, this.dir);
    await this.write();
    return result;
  }
}
