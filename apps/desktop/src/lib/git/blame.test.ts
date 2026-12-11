import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DAY } from '$lib/age';
import { contrast, mix, over, parseHex, TOKENS, type Rgb } from '@monolith/design-system/palette';
import { DRAWN_THEMES } from '@monolith/design-system/theme';
import type { BlameCommit } from './api';
import { commitsOf, gitLinesOf, HEAT_STEPS, heatsOf, keptLines, nameOf } from './blame';
const commit = (id: string, name: string, days: number, uncommitted = false): BlameCommit => ({
  id: id.repeat(40),
  author: { name, email: `${name.toLowerCase().replace(/\s/gu, '')}@example.invalid` },
  time: 1_000 * DAY - days * DAY,
  summary: name,
  uncommitted,
});

describe('Blame of a text (2.7)', () => {
  it('gives each line its commit, none to lines not committed, and says who by a word', () => {
    const view = {
      commits: [commit('a', 'Sam Reed', 3), commit('b', 'Kim', 40), commit('0', '', 0, true)],
      lines: [0, 0, 1, 0, 2, 2],
      truncated: false,
    };
    expect(commitsOf(view).map((c) => c?.summary ?? null)).toEqual([
      'Sam Reed',
      'Sam Reed',
      'Kim',
      'Sam Reed',
      null,
      null,
    ]);
    expect(nameOf(view.commits[0] as BlameCommit)).toBe('Sam');
    expect(nameOf(view.commits[1] as BlameCommit)).toBe('Kim');
    // Git has an e-mail and no name.
    expect(nameOf({ ...commit('c', ' ', 1), author: { name: ' ', email: 'ci@example.invalid' } })).toBe(
      'ci@example.invalid',
    );
  });

  it('makes a line’s bar as strong as its change is new among the file’s, the newest and oldest apart', () => {
    expect(HEAT_STEPS).toBe(5);
    const steps = (commits: BlameCommit[]) => [...heatsOf(commits).values()];
    // Four commits as in an old file: the newest at full strength, the oldest the faintest, the
    // others spread between by their place, not by how many days they are apart.
    const [kim, oscar, andrii, sam] = [
      commit('k', 'Kim', 3),
      commit('o', 'Oscar', 14),
      commit('a', 'Andrii', 120),
      commit('s', 'Sam', 210),
    ];
    expect(steps([andrii, kim, sam, oscar])).toEqual([3, 0, 4, 1]);
    // Every file has its ends, however old: two commits of years ago are the two ends.
    expect(steps([commit('x', 'X', 900), commit('y', 'Y', 1_400)])).toEqual([0, 4]);
    expect(steps([commit('x', 'X', 1), commit('y', 'Y', 2), commit('z', 'Z', 3)])).toEqual([0, 2, 4]);
    // One commit, or several of one moment, is the newest.
    expect(steps([sam])).toEqual([0]);
    expect(steps([commit('x', 'X', 5), commit('y', 'Y', 5)])).toEqual([0, 0]);
    // Many commits spread over every step, in order.
    const many = Array.from({ length: 12 }, (_, i) => commit(String.fromCharCode(97 + i), 'A', i));
    const spread = steps(many);
    expect(spread[0]).toBe(0);
    expect(spread.at(-1)).toBe(4);
    expect(new Set(spread).size).toBe(HEAT_STEPS);
    expect(spread.every((s, i) => i === 0 || s >= (spread[i - 1] as number))).toBe(true);
  });

  it('draws the steps apart on the editor’s ground, the newest seen as a mark', () => {
    // Each step's colour in styles/tokens.css: the newest is `--blame-heat`, the rest a share of it
    // over `--line`.
    const css = readFileSync(
      new URL('../../../../../packages/design-system/src/styles/tokens.css', import.meta.url),
      'utf8',
    );
    const shares = Array.from({ length: HEAT_STEPS }, (_, step) => {
      const value = new RegExp(String.raw`--blame-heat-${step}: ([^;]+);`).exec(css)?.[1];
      if (value === 'var(--blame-heat)') return 100;
      const share = /^color-mix\(in srgb, var\(--blame-heat\) (\d+)%, var\(--line\)\)$/.exec(
        value ?? '',
      )?.[1];
      expect(share, `--blame-heat-${step}`).toBeDefined();
      return Number(share);
    });
    const rgb = (color: string): Rgb => parseHex(color) ?? [0, 0, 0];
    for (const theme of DRAWN_THEMES) {
      const t = TOKENS[theme];
      const ground = rgb(t.ground);
      const steps = shares.map((share) => mix(rgb(t.line), rgb(t['blame-heat']), share / 100));
      const seen = steps.map((step) => contrast(step, ground));
      // A bar the colour says something with has 3:1 at its newest; each older one fades more.
      expect(seen[0], theme).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < steps.length; i++) {
        expect(seen[i], `${theme} ${i}`).toBeLessThan(seen[i - 1] as number);
        expect(contrast(steps[i] as Rgb, steps[i - 1] as Rgb), `${theme} ${i}`).toBeGreaterThanOrEqual(1.1);
      }
      // The oldest is still a bar, not the placeholder's grey.
      expect(contrast(steps[4] as Rgb, rgb(t['selected-ground'])), theme).toBeGreaterThanOrEqual(1.1);
      // Every other run lies on a band, `--hover` over the ground: the bars are seen on it too.
      const band = over(t.hover, ground);
      for (const step of steps) expect(contrast(step, band), theme).toBeGreaterThanOrEqual(1.1);
    }
  });

  it('counts lines as git does: the end of the last one starts none, an empty text has none', () => {
    // "a\nb\n" is three lines to the editor, the last one empty.
    expect(gitLinesOf(3, '', [true, true])).toEqual([0, 1, -1]);
    expect(gitLinesOf(2, 'b', [true])).toEqual([0, 1]);
    expect(gitLinesOf(1, '', [])).toEqual([-1]);
    // A lone `\r` ends the editor's line, not git's: "a\rb\nc\r" is two lines to git.
    expect(gitLinesOf(4, '', [false, true, false])).toEqual([0, 0, 1, 1]);
    expect(gitLinesOf(3, '', [false, true])).toEqual([0, 0, -1]);
  });

  it('keeps the lines an edit did not touch where they are now', () => {
    const saved = ['a', 'b', 'c', 'd', 'e'];
    expect(keptLines(saved, saved)).toEqual([1, 2, 3, 4, 5]);
    // Two lines typed after the second, one line changed.
    expect(keptLines(saved, ['a', 'b', 'x', 'y', 'c', 'd', 'e'])).toEqual([1, 2, 5, 6, 7]);
    expect(keptLines(saved, ['a', 'b', 'C', 'd', 'e'])).toEqual([1, 2, null, 4, 5]);
    // A line removed, and two changes far apart that kept the count.
    expect(keptLines(saved, ['a', 'c', 'd', 'e'])).toEqual([1, null, 2, 3, 4]);
    expect(keptLines(saved, ['A', 'b', 'c', 'd', 'E'])).toEqual([null, 2, 3, 4, null]);
    expect(keptLines(['a', 'a'], ['a'])).toEqual([1, null]);
  });
});
