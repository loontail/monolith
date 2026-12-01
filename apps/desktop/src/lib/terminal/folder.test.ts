import { afterEach, describe, expect, it } from 'vitest';
import { useOs } from '$lib/platform';
import { joinSubdir } from './folder';

afterEach(() => useOs(null));

describe("a worktree's subfolder", () => {
  it('joins with the system separator', () => {
    expect(joinSubdir(String.raw`C:\src\atlas-wt`, String.raw`apps\web`)).toBe(
      String.raw`C:\src\atlas-wt\apps\web`,
    );
    useOs('macos');
    expect(joinSubdir('/src/atlas-wt', String.raw`apps\web`)).toBe('/src/atlas-wt/apps/web');
  });
});
