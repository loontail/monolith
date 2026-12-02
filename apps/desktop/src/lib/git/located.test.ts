// A file's repository, known again at once to a view of it that comes back.

import { describe, expect, it } from 'vitest';
import type { TabTarget } from '$lib/layout/strip';
import type { Located } from './projects.svelte';
import { foundOf, keepFound, KEPT_FOUND } from './located.svelte';

const file = (path: string, base = 'C:\\src\\atlas'): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base,
  path,
});
const at = (path: string) => ({ kind: 'found', repo: {}, path }) as unknown as Located;

describe('the repository of a file', () => {
  it('is known at once where it was found, and forgotten where it is not any more', () => {
    expect(foundOf(file('a.rs'))).toBeNull();
    const found = at('a.rs');
    keepFound(file('a.rs'), found);
    expect(foundOf(file('a.rs'))).toBe(found);
    expect(foundOf(file('a.rs', 'C:\\src\\other'))).toBeNull();
    expect(foundOf(null)).toBeNull();
    keepFound(file('a.rs'), { kind: 'gone' });
    expect(foundOf(file('a.rs'))).toBeNull();
  });

  it(`is kept for the last ${KEPT_FOUND} files`, () => {
    for (let i = 0; i <= KEPT_FOUND; i++) keepFound(file(`f${i}.rs`), at(`f${i}.rs`));
    expect(foundOf(file('f0.rs'))).toBeNull();
    expect(foundOf(file('f1.rs'))).not.toBeNull();
    // Found again, it is the latest.
    keepFound(file('f1.rs'), at('f1.rs'));
    keepFound(file('new.rs'), at('new.rs'));
    expect(foundOf(file('f1.rs'))).not.toBeNull();
    expect(foundOf(file('f2.rs'))).toBeNull();
  });
});
