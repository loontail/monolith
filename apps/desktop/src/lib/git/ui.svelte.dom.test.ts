// Where a popover chosen in a row's menu hangs: the row, else the Branch tool, else the head's branch.

import { afterEach, describe, expect, it } from 'vitest';
import { rowAnchor } from './ui.svelte';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('rowAnchor', () => {
  it('hangs at the row, then at the Branch tool, then at the head’s branch', () => {
    document.body.innerHTML = `
      <div data-git-toolbar>
        <button data-git-branch>main</button>
        <button data-git-tool="branch">Branch</button>
      </div>
      <div data-ref-row="local main"></div>`;
    const at = (el: HTMLElement | null) => el?.outerHTML.split('>')[0];
    expect(at(rowAnchor('refRow', 'local main'))).toBe('<div data-ref-row="local main"');
    // The branch menu's rows are none of the refs': the Branch tool.
    expect(at(rowAnchor('refRow', 'local topic'))).toBe('<button data-git-tool="branch"');
    // The Branch tool in the head's ⋯: the head's branch, never nowhere.
    document.querySelector('[data-git-tool]')?.remove();
    expect(at(rowAnchor('refRow', 'local topic'))).toBe('<button data-git-branch=""');
  });
});
