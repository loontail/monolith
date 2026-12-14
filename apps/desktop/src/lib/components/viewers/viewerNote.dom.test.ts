// A viewer's notes line: every note shows, whatever its id, and a line that is cut ends flush and
// gives all of it on hover.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, measureCuts, settle, show } from '@monolith/design-system/dom';
import ViewerNote from './ViewerNote.svelte';

afterEach(cleanup);

describe('the notes line', () => {
  it('shows notes that share an id, each once, a dot between them', () => {
    show(ViewerNote, {
      notes: [
        { id: 'columnsNotShown', text: 'Columns not shown: 1' },
        { id: 'columnsNotShown', text: 'Columns not shown: 2' },
      ],
    });
    const line = $('[data-preview-note]');
    expect(line.textContent).toBe('Columns not shown: 1 · Columns not shown: 2');
    expect(line.dataset.previewNote).toBe('columnsNotShown columnsNotShown');
  });

  it('a cut line ends with its ellipsis against its words and names all its notes on hover', async () => {
    // 7 px a letter: the room of "Has macros; they are not " and the ellipsis.
    measureCuts(() => 26 * 7);
    show(ViewerNote, {
      notes: [
        { id: 'macros', text: 'Has macros; they are not read or run' },
        { id: 'office', text: 'LibreOffice is not installed' },
      ],
    });
    await settle();
    const line = $('[data-preview-note]');
    expect(line.dataset.cut).toBe('end');
    // What shows: the words, then the ellipsis; the rest is on the line, unseen.
    const shown = line.cloneNode(true) as HTMLElement;
    shown.querySelector('.hidden-part')?.remove();
    shown.querySelector('.mark')?.replaceWith('…');
    expect(shown.textContent).toBe('Has macros; they are not…');
    expect(line.dataset.tip).toBe('Has macros; they are not read or run · LibreOffice is not installed');
  });
});
