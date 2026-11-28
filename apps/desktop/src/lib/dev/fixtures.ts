// DEV ONLY (tests): the recorded CLI fixtures, `fixtures/claude/<version>/`, one folder per
// Claude Code version. Tests read the newest folder, as the Rust tests do
// (`scrub_fixtures::fixtures::newest`), so a new version's recordings replace the old ones
// everywhere at once.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `fixtures/claude` of the repository. */
export const FIXTURES_ROOT = fileURLToPath(new URL('../../../../../fixtures/claude/', import.meta.url));

const version = (name: string): number[] | null => {
  const parts = name.split('.');
  return parts.length === 3 && parts.every((p) => /^\d+$/u.test(p)) ? parts.map(Number) : null;
};

/** The version folders' names, oldest first. */
export function fixtureVersions(root = FIXTURES_ROOT): string[] {
  const named = readdirSync(root)
    .filter((n) => statSync(join(root, n)).isDirectory())
    .flatMap((n) => {
      const v = version(n);
      return v ? [{ n, v }] : [];
    });
  const order = (a: number[], b: number[]) => a.reduce((d, n, i) => d || n - (b[i] ?? 0), 0);
  named.sort((a, b) => order(a.v, b.v));
  return named.map((x) => x.n);
}

/** The newest version folder: its version and its path. */
export function newestFixtures(root = FIXTURES_ROOT): { version: string; dir: string } {
  const newest = fixtureVersions(root).at(-1);
  if (!newest) throw new Error(`no version folder in ${root}`);
  return { version: newest, dir: join(root, newest) };
}

/** A file of the newest folder (`events/shapes.json`), as text. */
export function readFixture(rel: string): string {
  return readFileSync(join(newestFixtures().dir, rel), 'utf8');
}

/** A JSON file of the newest folder. */
export function fixtureJson<T>(rel: string): T {
  return JSON.parse(readFixture(rel)) as T;
}

/** Whether the newest folder has the file. */
export function hasFixture(rel: string): boolean {
  return existsSync(join(newestFixtures().dir, rel));
}
