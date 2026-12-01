import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DAY, HOUR, MONTH, WEEK } from '$lib/age';
import { contrast, mix, parseHex, TOKENS, type Rgb } from '$lib/palette';
import { DRAWN_THEMES } from '$lib/theme.svelte';
import type { BlameCommit } from './api';
import { commitsOf, gitLinesOf, HEAT_STEPS, heatOf, keptLines, nameOf } from './blame';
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

  it('makes a line’s bar as strong as its change is new: an hour, a day, a week, a month, older', () => {
    const now = 1_000 * DAY;
    const ages = [0, HOUR - 1, HOUR, DAY - 1, DAY, WEEK - 1, WEEK, MONTH - 1, MONTH, 3_000 * DAY];
    expect(ages.map((age) => heatOf(now - age, now))).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    // A commit dated after the clock (another machine's) is new.
    expect(heatOf(now + DAY, now)).toBe(0);
    expect(HEAT_STEPS).toBe(5);
  });

  it('draws the steps apart on the editor’s ground, the newest seen as a mark', () => {
    // Each step's colour in styles/tokens.css: the newest is `--blame-heat`, the rest a share of it
    // over `--line`.
    const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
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
