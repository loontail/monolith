// The preview of a language server's edit: what it says of how much changes.

import { Text } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '@monolith/design-system/dom';
import type { EditPlan, PlannedFile } from '$lib/workspace/lsp/edits';
import { lspUi } from '$lib/workspace/lsp/ui.svelte';
import EditPreviewDialog from './EditPreviewDialog.svelte';

const at = (line: number) => ({ start: { line, character: 0 }, end: { line, character: 3 } });

function file(name: string, lines: number): PlannedFile {
  return {
    uri: `file:///C:/p/${name}`,
    resolved: { display: name } as PlannedFile['resolved'],
    edits: Array.from({ length: lines }, (_, i) => ({ range: at(i), newText: 'new' })),
    preview: Array.from({ length: lines }, (_, i) => ({ line: i + 1, before: 'old', after: 'new' })),
    source: { kind: 'buffer', doc: Text.of(['old']) },
  } as PlannedFile;
}

async function summaryOf(files: PlannedFile[]): Promise<string> {
  const plan: EditPlan = { label: 'Rename', files, count: files.reduce((n, f) => n + f.edits.length, 0) };
  void lspUi.ask(plan);
  show(EditPreviewDialog as never, {});
  await settle();
  const text = $('[data-lsp-preview] [data-dialog-description]').textContent?.trim() ?? '';
  lspUi.answer(false);
  await cleanup();
  return text;
}

afterEach(async () => {
  lspUi.answer(false);
  await cleanup();
});

describe('the edit preview', () => {
  it('says how much changes in words that fit one change too', async () => {
    expect(await summaryOf([file('a.rs', 1)])).toBe('1 change in 1 file');
    expect(await summaryOf([file('a.rs', 3)])).toBe('3 changes in 1 file');
    expect(await summaryOf([file('a.rs', 2), file('b.rs', 1)])).toBe('3 changes in 2 files');
  });
});
