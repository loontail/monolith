// Problems and References (files-editor.md 2.3): what a language server says and the lines it points
// at are data. A message, a symbol or a code line that holds a bidi override or a zero-width
// character shows it as a token, so the list never reads as other code than the file holds.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '$lib/components/ui/dom';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { problems } from '$lib/workspace/lsp/problems.svelte';
import { NO_MARKS } from '$lib/workspace/treeMarks';
import ResultList from './ResultList.svelte';

const BASE = 'C:\\src\\p';
const CODE = 'let ok = 1; /*\u202e } if (admin) { */';
const SHOWN = 'let ok = 1; /*⟨U+202E⟩ } if (admin) { */';

afterEach(async () => {
  await cleanup();
  problems.clear('s1');
  filesPanel.refs = null;
});

describe('the problem and reference lists', () => {
  it('show what a problem’s message and source hide as tokens', async () => {
    const source = { key: 's1', name: 'x', projectId: 'p1', folder: BASE, resolve: async () => null };
    const diagnostic = {
      message: `unused: ${CODE}`,
      source: 'li\u200bnt',
      range: { start: { line: 2, character: 4 } },
    };
    problems.publish(source, 'file:///C:/src/p/src/a.rs', [diagnostic as never]);
    show(ResultList as never, { list: 'problems', projectId: 'p1', marks: NO_MARKS });
    await settle();
    expect($('[data-problem] span.flex-1').textContent?.trim()).toBe(`unused: ${SHOWN}`);
  });

  it('show what a symbol and the lines that use it hide as tokens, the match where it is', async () => {
    const target = { scope: { kind: 'project', id: 'p1' } as const, base: BASE, path: 'src/a.rs' };
    filesPanel.refs = {
      symbol: 'o\u200bk',
      status: 'ready',
      items: [{ target, line: 3, columns: [4, 6], text: CODE }],
      retry: null,
    };
    show(ResultList as never, { list: 'references', projectId: 'p1', marks: NO_MARKS });
    await settle();
    expect(document.querySelector('h2')?.textContent).toContain('o⟨U+200B⟩k');
    const line = $('[data-reference="3"]');
    expect(line.querySelector('span.flex-1')?.textContent).toBe(SHOWN);
    expect(line.querySelector('.bg-find')?.textContent?.trim()).toBe('ok');
  });
});
