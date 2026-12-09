// Where a popover chosen in a row's menu hangs: the row, else the Branch tool, else the head's ⋯, else
// the head of a file in the graph's place.

import { afterEach, describe, expect, it } from 'vitest';
import { rowAnchor } from './ui.svelte';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('rowAnchor', () => {
  it('hangs at the row, then at the Branch tool, then at the head’s ⋯, then at a file’s head', () => {
    document.body.innerHTML = `
      <div data-git-graph-island>
        <div data-git-toolbar data-pane-head>
          <button data-git-tool="branch">Branch</button>
          <button data-git-tool="more">More</button>
        </div>
      </div>
      <div data-ref-row="local main"></div>`;
    const at = (el: HTMLElement | null) => el?.outerHTML.split('>')[0];
    expect(at(rowAnchor('refRow', 'local main'))).toBe('<div data-ref-row="local main"');
    // The branch menu's rows are none of the refs': the Branch tool.
    expect(at(rowAnchor('refRow', 'local topic'))).toBe('<button data-git-tool="branch"');
    // The Branch tool in the head's ⋯: that ⋯, never nowhere.
    document.querySelector('[data-git-tool="branch"]')?.remove();
    expect(at(rowAnchor('refRow', 'local topic'))).toBe('<button data-git-tool="more"');
    // A file in the graph's place, no head of tools: the file's head.
    (document.querySelector('[data-git-graph-island]') as HTMLElement).innerHTML =
      '<div data-pane-head></div>';
    expect(at(rowAnchor('refRow', 'local topic'))).toBe('<div data-pane-head=""');
  });
});
