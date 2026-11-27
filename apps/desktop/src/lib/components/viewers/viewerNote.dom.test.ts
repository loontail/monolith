// A viewer's notes line (files-editor.md 2.11): every note shows, whatever its id, and a line that
// is cut gives all of it on hover.

import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, settle, show } from '../ui/dom';
import ViewerNote from './ViewerNote.svelte';

afterEach(cleanup);

describe('the notes line', () => {
  it('shows notes that share an id, each once', () => {
    show(ViewerNote, {
      notes: [
        { id: 'columnsNotShown', text: 'Columns not shown: 1' },
        { id: 'columnsNotShown', text: 'Columns not shown: 2' },
      ],
    });
    expect(all('[data-preview-note]').map((n) => n.textContent?.trim())).toEqual([
      'Columns not shown: 1',
      'Columns not shown: 2',
    ]);
  });

  it('a cut line names all its notes on hover', async () => {
    show(ViewerNote, {
      notes: [
        { id: 'macros', text: 'Has macros; they are not read or run' },
        { id: 'office', text: 'LibreOffice is not installed' },
      ],
    });
    const line = $('[data-viewer-note] > span');
    // The page lays nothing out here: the line is made narrower than its text.
    Object.defineProperty(line, 'clientWidth', { value: 100 });
    Object.defineProperty(line, 'scrollWidth', { value: 400 });
    line.dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect(line.title).toBe('Has macros; they are not read or run · LibreOffice is not installed');
  });
});
