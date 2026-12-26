// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * One folder for all that the tests of a run put into the system's temporary one, taken away with the run: a test makes
 * its own with `mkdtemp(join(tmpdir(), …))` as ever, and has nothing to clean up.
 */
export default function temporaryFiles(): () => void {
  const folder = mkdtempSync(join(tmpdir(), 'diet-app-tests-'));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = folder;
  return () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // A folder a test took the right to write from: the system clears it with its temporary files.
    }
  };
}
