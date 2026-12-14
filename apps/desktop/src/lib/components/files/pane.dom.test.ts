// The Files panel is a pane of its own under the right panel's head (../ui/scrollEdge.ts): what
// scrolls in it passes under its field, or under a list's head, and ends on that head's line, not on
// a line of the panel's head above them.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { NO_MARKS } from '$lib/workspace/treeMarks';
import { $ as one, all, cleanup, settle, show } from '@monolith/design-system/dom';
import FilesPanelOf from './FilesPanel.svelte';
import ResultListOf from './ResultList.svelte';

const FilesPanel = FilesPanelOf as unknown as Component<Record<string, unknown>>;
const ResultList = ResultListOf as unknown as Component<Record<string, unknown>>;

function scroll(el: HTMLElement, top: number): void {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
}

beforeEach(async () => {
  await installDevMocks('ref');
  // The right panel around it is a pane with a head of its own.
  document.body.setAttribute('data-pane', '');
});

afterEach(async () => {
  filesPanel.find?.clear();
  await cleanup();
  document.body.removeAttribute('data-pane');
  document.body.removeAttribute('data-scrolled');
});

describe('the Files panel’s head', () => {
  it('is its field: a scrolled tree marks the Files pane, not the panel around it', async () => {
    show(FilesPanel, { context: { projectId: ATLAS, chat: null, session: null } });
    await vi.waitFor(() => expect(all('[data-file-tree] [data-file-row]').length).toBeGreaterThan(0));
    await settle();
    const pane = one('[data-files-panel]');
    expect(pane.hasAttribute('data-pane')).toBe(true);
    // One head, the field's row: its line runs the panel's width, past the panel's own padding.
    const heads = all('[data-files-panel] [data-pane-head]');
    expect(heads).toHaveLength(1);
    expect(heads[0]?.parentElement).toBe(pane);
    expect(heads[0]?.className).toMatch(/(?:^|\s)-mx-1\.5(?:\s|$)/);
    expect(heads[0]?.querySelector('input')).toBeTruthy();
    const tree = one('[data-file-tree] [role="tree"]');
    scroll(tree, 40);
    expect([pane.hasAttribute('data-scrolled'), document.body.hasAttribute('data-scrolled')]).toEqual([
      true,
      false,
    ]);
    scroll(tree, 0);
    expect(pane.hasAttribute('data-scrolled')).toBe(false);
  });

  it('is a list’s way back and title over the list', async () => {
    const found = filesPanel.looking('size', () => {});
    show(ResultList, { list: 'references', projectId: ATLAS, marks: NO_MARKS, onback: () => {} });
    found.found([
      {
        target: { scope: { kind: 'project', id: ATLAS }, base: 'C:\\src', path: 'src/a.rs' },
        line: 3,
        columns: [4, 8],
        text: 'let size = 1;',
      },
    ]);
    await settle();
    const head = one('[data-file-list] > [data-pane-head]');
    expect([!!head.querySelector('[data-list-back]'), head.querySelector('h2')?.textContent]).toEqual([
      true,
      expect.stringContaining('size'),
    ]);
    // The list scrolls under it, apart from it.
    expect(head.contains(one('[data-references]'))).toBe(false);
  });
});
