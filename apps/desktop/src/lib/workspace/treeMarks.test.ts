import { describe, expect, it } from 'vitest';
import { buildMarks, letterOf, markOf, NO_MARKS } from './treeMarks';

describe('git’s marks in the tree (files-editor.md 2.1)', () => {
  it('reads git’s two letters as the Changes panel does', () => {
    const cases: [string, ReturnType<typeof letterOf>][] = [
      ['??', 'A'],
      ['A.', 'A'],
      ['.A', 'A'],
      ['AM', 'A'],
      ['M.', 'M'],
      ['.M', 'M'],
      ['MM', 'M'],
      ['.T', 'M'],
      ['R.', 'R'],
      ['RM', 'R'],
      ['C.', 'R'],
      ['D.', 'D'],
      ['.D', 'D'],
      ['MD', 'D'],
      ['UU', '!'],
      ['AA', '!'],
      ['DD', '!'],
      ['AU', '!'],
      ['UD', '!'],
      ['UA', '!'],
      ['DU', '!'],
      ['..', null],
    ];
    for (const [code, want] of cases) expect(letterOf(code), code).toBe(want);
  });

  it('marks files, the folders above them, untracked folders and ghosts', () => {
    const marks = buildMarks([
      {
        path: 'C:\\src\\atlas',
        files: [
          { path: 'crates/pty/src/lib.rs', code: '.M' },
          { path: 'crates/runtime/tests/resize.rs', code: '??' },
          { path: 'README.md', code: 'M.' },
          { path: 'docs/new/', code: '??' },
          { path: 'crates/old.rs', code: '.D' },
        ],
      },
    ]);
    const at = (rel: string) => markOf('C:\\src\\atlas', rel);
    expect(marks.letter(at('crates/pty/src/lib.rs'))).toBe('M');
    expect(marks.letter(at('CRATES/PTY/SRC/LIB.RS'))).toBe('M');
    expect(marks.letter(at('crates/runtime/tests/resize.rs'))).toBe('A');
    expect(marks.letter(at('docs/new/deep/a.md'))).toBe('A');
    expect(marks.letter(at('crates/runtime/src/lifecycle.rs'))).toBeNull();
    expect(marks.folder(at('crates/pty'))).toBe('changed');
    expect(marks.folder(at('crates/runtime'))).toBe('added');
    expect(marks.folder(at('crates/runtime/tests'))).toBe('added');
    expect(marks.folder(at('crates'))).toBe('changed');
    expect(marks.folder(at('docs/new'))).toBe('added');
    expect(marks.folder(at('docs/new/deep'))).toBe('added');
    expect(marks.folder(at('apps'))).toBeNull();
    expect(marks.ghosts(at('crates'))).toEqual(['old.rs']);
    expect(marks.ghosts(at(''))).toEqual([]);
    expect(marks.empty).toBe(false);
    expect(NO_MARKS.letter('x')).toBeNull();
  });

  it('lets the deepest repository speak for its own files', () => {
    const marks = buildMarks([
      { path: 'C:\\p\\vendor\\lib', files: [{ path: 'a.rs', code: '.M' }] },
      {
        path: 'C:\\p',
        files: [
          { path: 'vendor/lib/a.rs', code: '??' },
          { path: 'b.rs', code: 'UU' },
        ],
      },
    ]);
    expect(marks.letter('C:\\p\\vendor\\lib\\a.rs')).toBe('M');
    expect(marks.folder('C:\\p\\vendor')).toBe('changed');
    expect(marks.letter('C:\\p\\b.rs')).toBe('!');
  });
});
