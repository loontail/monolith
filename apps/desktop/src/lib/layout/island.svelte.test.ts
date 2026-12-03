// Where the main island stands: the view on screen claims its place, the last claim holds, and only
// the one that holds gives the row back.

import { describe, expect, it } from 'vitest';
import { islands } from './island.svelte';

describe('the main island', () => {
  it('is the whole row until a view claims its place, and again once that view gives it back', () => {
    expect(islands.main).toEqual({ left: 0, right: 0 });
    const back = islands.claim({ left: 236, right: 372 });
    expect(islands.main).toEqual({ left: 236, right: 372 });
    back();
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });

  it('follows the last claim; a view that claimed before gives back nothing that is not its own', () => {
    const git = islands.claim({ left: 236, right: 372 });
    const page = islands.claim({ left: 505, right: 0 });
    git();
    expect(islands.main).toEqual({ left: 505, right: 0 });
    page();
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });
});
