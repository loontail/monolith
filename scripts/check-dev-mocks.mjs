#!/usr/bin/env node
// Checks that a production build of the desktop UI carries none of the dev mocks
// (apps/desktop/src/lib/dev, docs/design/ui-sessions.md "Dev mocks") and not the gallery of
// primitives (lib/dev/gallery). Both load only behind `import.meta.env.DEV` plus a flag in the
// address (`?devMocks=`, `?gallery`); Vite drops that branch from production builds, and this
// script proves it on the built files.
//
//   pnpm -C apps/desktop build && node scripts/check-dev-mocks.mjs [<build dir>]
//
// Exit code 0 when no marker is found, 1 when one is, 2 when there is no build.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = process.argv[2] ?? join(root, 'apps', 'desktop', 'build');

/** Strings that exist only in the dev mocks, their fixtures and the gallery of primitives. */
export const MARKERS = [
  'installDevMocks',
  'devMocks',
  'fake-cli',
  'mockwork',
  'issue-tracker',
  'dev mock',
  'monolith design gallery',
];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let list;
try {
  list = files(buildDir).filter((f) => /\.(js|html|css|json)$/.test(f));
} catch {
  console.error(`check-dev-mocks: no build at ${buildDir}; run pnpm -C apps/desktop build first`);
  process.exit(2);
}
if (list.length === 0) {
  console.error(`check-dev-mocks: ${buildDir} has no built files`);
  process.exit(2);
}

const hits = [];
for (const file of list) {
  const text = readFileSync(file, 'utf8');
  for (const marker of MARKERS) if (text.includes(marker)) hits.push(`${relative(root, file)}: ${marker}`);
}
if (hits.length > 0) {
  console.error('check-dev-mocks: dev mock code found in the production build:');
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
console.log(`check-dev-mocks: ${list.length} built files, no dev mock code`);
