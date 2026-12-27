// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogueDirectory } from '../../testing/catalogue.js';
import { computeDataState, readSeedInputs } from './data-hash.js';

const copyOfTheData = () => {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-data-hash-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  return dir;
};

describe('the hash of the curated data', () => {
  it('is the same for the same files, wherever they are, and another once one of them changes', () => {
    const [one, other] = [copyOfTheData(), copyOfTheData()];
    expect(computeDataState(one).hash).toBe(computeDataState(other).hash);

    writeFileSync(join(other, 'substitutions.json'), '[]');
    expect(computeDataState(one).hash).not.toBe(computeDataState(other).hash);
  });

  it('is not the one a version took that read the same files in another way, so that its update is offered', () => {
    const dir = copyOfTheData();
    const { files, batches } = readSeedInputs(dir);
    const ofTheBytesAlone = createHash('sha256');
    for (const [name, bytes] of files) {
      if (bytes) ofTheBytesAlone.update(`${name}:`).update(bytes);
      else ofTheBytesAlone.update(`${name}:missing`);
    }
    for (const batch of batches) ofTheBytesAlone.update(`${batch.path}:`).update(batch.bytes);

    expect(computeDataState(dir).hash).not.toBe(ofTheBytesAlone.digest('hex'));
  });
});
