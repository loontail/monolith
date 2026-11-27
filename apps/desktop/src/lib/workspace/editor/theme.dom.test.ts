// The editor's look where a rule of its own draws it (files-editor.md 2.8): Rust's primitive types in
// the keyword colour, as drawn on the screen `file`.

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { languageNamed, loadLanguage } from './languages';

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

describe('Rust in the editor', () => {
  it('colours its primitive types as keywords, and no other type', async () => {
    const desc = languageNamed('Rust');
    const support = desc ? await loadLanguage(desc) : null;
    expect(support).not.toBeNull();
    view = new EditorView({
      state: EditorState.create({
        doc: 'pub fn resize(&self, cols: u16, rows: u16, s: Session) -> Option<bool> {}\nlet name: &str = "u8";\n',
        extensions: support ? [support] : [],
      }),
      parent: document.body,
    });
    const marked = () =>
      [...(view?.contentDOM.querySelectorAll('.syn-keyword') ?? [])].map((el) => el.textContent);
    await vi.waitFor(() => expect(marked()).toEqual(['u16', 'u16', 'bool', 'str']));
  });

  it('is the same support each time it is loaded', async () => {
    const desc = languageNamed('Rust');
    if (!desc) throw new Error('no Rust');
    expect(await loadLanguage(desc)).toBe(await loadLanguage(desc));
    const python = languageNamed('Python');
    if (!python) throw new Error('no Python');
    expect(await loadLanguage(python)).toBe(python.support);
  });
});
