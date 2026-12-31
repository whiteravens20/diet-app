// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

// Run: `node --test scripts/security-promises.test.mjs`
//
// What SECURITY.md promises of the image and of the supply chain, held to the files that keep it. Without a line that
// only takes something away, or only looks for something, the image still builds and runs and every check of the
// pipeline passes. What the Compose files promise is held in apps/api/src/config/env.test.ts.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The lines of a file that say something: no comment, and nothing empty. */
const said = (path) =>
  read(path)
    .split('\n')
    .filter((line) => line.trim() && !line.trim().startsWith('#'));

/** The instructions of each stage of the Dockerfile, a continued one on one line, its `FROM` first. */
function stagesOf(path) {
  const instructions = said(path)
    .join('\n')
    .replaceAll(/\\\n\s*/g, ' ')
    .split('\n');
  const stages = [];
  for (const instruction of instructions) {
    if (instruction.startsWith('FROM ')) stages.push([]);
    stages.at(-1)?.push(instruction);
  }
  return stages;
}

test('the image begins with one base, pinned by its version and its digest', () => {
  const [base, ...others] = stagesOf('infra/docker/Dockerfile').map(([from]) => from);
  assert.match(base, /^FROM node:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64} AS base$/);
  for (const from of others) assert.match(from, /^FROM base AS /);
});

test('the image is brought up to date, has no package manager and runs as no root', () => {
  const shipped = stagesOf('infra/docker/Dockerfile').at(-1);
  const upgraded = shipped.findIndex((one) => one.startsWith('RUN apk upgrade --no-cache'));
  assert.ok(upgraded > 0, 'the packages of the base image are not brought up to date');
  assert.match(shipped[upgraded], /&& apk del --no-network apk-tools$/);
  const removed = shipped.findIndex((one) => one.startsWith('RUN rm -rf '));
  for (const path of [
    '/usr/local/lib/node_modules/npm',
    '/usr/local/lib/node_modules/corepack',
    '/usr/local/bin/npm',
    '/usr/local/bin/npx',
    '/usr/local/bin/corepack',
    '/usr/local/bin/yarn',
    '/usr/local/bin/yarnpkg',
    '/opt/yarn-v*',
  ]) {
    assert.ok(shipped[removed]?.split(/\s+/).includes(path), `${path} stays in the image`);
  }
  const users = shipped.filter((one) => one.startsWith('USER '));
  assert.deepEqual(users, ['USER node']);
});

test('no install script runs while the image is built, but for the engine of Prisma', () => {
  const commands = stagesOf('infra/docker/Dockerfile')
    .flat()
    .filter((one) => one.startsWith('RUN '))
    .flatMap((one) => one.slice(4).split('&&'))
    .map((command) => command.trim());
  const installs = commands.filter((command) => /^npm (ci|i|install)\b/.test(command));
  assert.ok(installs.length > 0);
  for (const install of installs) assert.match(install, / --ignore-scripts\b/);
  assert.deepEqual(
    commands.filter((command) => /^npm rebuild\b/.test(command)),
    ['npm rebuild @prisma/engines'],
  );
});

test('a version waits seven days, wherever it is proposed or taken', () => {
  const [, ...ecosystems] = said('.github/dependabot.yml')
    .join('\n')
    .split('- package-ecosystem: ');
  assert.ok(ecosystems.length >= 4);
  for (const ecosystem of ecosystems) {
    const [name] = ecosystem.split('\n');
    assert.match(ecosystem, /^ {4}cooldown:\n {6}default-days: 7$/m, `${name} has no cooldown`);
  }
  const npm = said('.npmrc');
  for (const setting of ['ignore-scripts=true', 'min-release-age=7'])
    assert.ok(npm.includes(setting), `.npmrc has no ${setting}`);
});

test('the pipeline looks for everything it is said to look for', () => {
  const security = said('.github/workflows/security.yml').join('\n');
  for (const [what, words] of [
    ['registry signatures', /run: npm audit signatures$/m],
    ['npm audit, of what ships', /audit-check\.mjs --dir \. --omit=dev --audit-level moderate$/m],
    ['npm audit, of everything', /audit-check\.mjs --dir \. --audit-level high$/m],
    [
      'Trivy, of the repository',
      /uses: aquasecurity\/trivy-action@[^\n]+\n\s+with:\n\s+scan-type: fs$/m,
    ],
    [
      'Trivy, of the image',
      /uses: aquasecurity\/trivy-action@[^\n]+\n\s+with:\n\s+scan-type: image$/m,
    ],
    ['Grype, of the image', /uses: anchore\/scan-action@/],
    ['dependency review', /uses: actions\/dependency-review-action@/],
    ['the pins of the actions', /run: \.github\/scripts\/verify-pins\.sh$/m],
    ['their advisories', /run: \.github\/scripts\/verify-pins\.sh --advisories$/m],
    ['the workflows, by zizmor', /uses: zizmorcore\/zizmor-action@/],
  ]) {
    assert.match(security, words, `nothing looks at ${what}`);
  }
  // A scan that finds something ends its job: neither of the two only tells.
  assert.equal(security.match(/^\s+exit-code: '1'/gm)?.length, 2);
  assert.doesNotMatch(security, /continue-on-error: true/);
  assert.match(read('.github/workflows/codeql.yml'), /uses: github\/codeql-action\/analyze@/);
});

test('no checkout leaves its token to the steps after it', () => {
  const folder = new URL('../.github/workflows/', import.meta.url);
  for (const file of readdirSync(folder)) {
    const [, ...checkouts] = said(`.github/workflows/${file}`)
      .join('\n')
      .split(/uses: actions\/checkout@/);
    for (const checkout of checkouts) {
      const [step] = checkout.split(/^\s*- /m);
      assert.match(
        step,
        /^\s+persist-credentials: false$/m,
        `a checkout in ${file} keeps its token`,
      );
    }
  }
});
