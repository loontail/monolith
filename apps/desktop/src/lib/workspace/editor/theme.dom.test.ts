// The editor's code in the roles of the style (`appHighlight`): keywords apart from control flow,
// functions apart from methods, types (primitive ones too) apart from properties and constants, names
// in capitals as constants (`codeColours`).

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { languageNamed, loadLanguage } from './languages';
import { codeColours, isConstantName } from './theme';

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

/** The editor with `doc` in `language`, and the words of each role as it draws them. */
async function drawn(language: string, doc: string): Promise<(role: string) => string[]> {
  const desc = languageNamed(language);
  const support = desc ? await loadLanguage(desc) : null;
  expect(support).not.toBeNull();
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [support ?? [], codeColours],
    }),
    parent: document.body,
  });
  return (role) =>
    [...(view?.contentDOM.querySelectorAll(`.syn-${role}`) ?? [])].map((el) => el.textContent ?? '');
}

describe('code in the editor', () => {
  it('gives Rust its roles: primitive types are types', async () => {
    const words = await drawn(
      'Rust',
      [
        'pub fn resize(&self, cols: u16, s: Session) -> Option<bool> {',
        '    if cols == 0 { return; }',
        '    self.pty.resize(cols); // kept',
        '}',
      ].join('\n'),
    );
    await vi.waitFor(() => expect(words('type')).toEqual(['u16', 'Session', 'Option', 'bool']));
    expect(words('keyword')).toEqual(['pub', 'fn', 'self', 'self']);
    expect(words('control')).toEqual(['if', 'return']);
    expect(words('function')).toEqual(['resize']);
    expect(words('method')).toEqual(['resize']);
    expect(words('property')).toEqual(['pty']);
    expect(words('number')).toEqual(['0']);
    expect(words('comment')).toEqual(['// kept']);
  });

  it('gives TypeScript its roles: constants, regular expressions, escapes, operators', async () => {
    const words = await drawn(
      'TypeScript',
      "const re = /a+/u;\nconst s = 'x\\n';\nif (ok === null) throw new Error(s);\n",
    );
    await vi.waitFor(() => expect(words('regex')).toEqual(['/a+/u']));
    expect(words('escape')).toEqual(['\\n']);
    expect(words('constant')).toEqual(['null']);
    expect(words('control')).toEqual(['if', 'throw']);
    expect(words('operator')).toEqual(['=', '=', '===']);
    expect(words('type')).toEqual(['Error']);
    expect(words('punctuation')).toContain(';');
  });

  it('draws names in capitals as constants, over the variable’s role, and no other name', async () => {
    const words = await drawn('TypeScript', 'const LIMIT = 1;\nconst size = LIMIT + max(T_MAX, X);\n');
    await vi.waitFor(() => expect(words('constant')).toEqual(['LIMIT', 'LIMIT', 'T_MAX']));
    // The constant's mark is the inner one: its colour is the one that shows.
    const spans = [...(view?.contentDOM.querySelectorAll('span') ?? [])].filter(
      (el) => el.textContent === 'LIMIT' && el.children.length === 0,
    );
    expect(spans.map((el) => el.className)).toEqual(['syn-constant', 'syn-constant']);
    expect(words('variable')).toContain('size');
    expect(words('function')).toEqual(['max']);
    // One letter is a name like any other; a name of mixed case is not one in capitals.
    expect([
      isConstantName('X'),
      isConstantName('MaxCols'),
      isConstantName('MAX_'),
      isConstantName('U8'),
    ]).toEqual([false, false, false, true]);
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
