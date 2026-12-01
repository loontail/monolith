import { describe, expect, it } from 'vitest';
import { commitTime, fullTime } from './age';

describe("a commit's time", () => {
  const at = Date.UTC(2026, 11, 1, 16, 29);

  it('is when it entered the history', () => {
    expect(commitTime(at, at)).toBe(fullTime(at));
    // Seconds apart (an amend right away) are the same time.
    expect(commitTime(at, at - 30_000)).toBe(fullTime(at));
  });

  it('says when it was written, where that was earlier (a rebased commit)', () => {
    const written = Date.UTC(2026, 10, 16, 6, 4);
    expect(commitTime(at, written)).toBe(`${fullTime(at)} (written ${fullTime(written)})`);
  });
});
