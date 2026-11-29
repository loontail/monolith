import { describe, expect, it } from 'vitest';
import { buildMarks, letterOf, markOf, NO_MARKS, type MarkedFile } from './treeMarks';

/** A changed file as Git's status lists it. */
const entry = (path: string, letter: string, over: Partial<MarkedFile> = {}): MarkedFile => ({
  path,
  letter,
  untracked: false,
  folder: path.endsWith('/'),
  ...over,
});
const untracked = (path: string) => entry(path, 'A', { untracked: true });

describe('git’s marks in the tree', () => {
  it('reads git’s letters as the Changes panel shows them', () => {
    const cases: [Pick<MarkedFile, 'letter' | 'untracked'>, ReturnType<typeof letterOf>][] = [
      [{ letter: 'A', untracked: true }, 'A'],
      [{ letter: 'A', untracked: false }, 'A'],
      [{ letter: 'M', untracked: false }, 'M'],
      [{ letter: 'T', untracked: false }, 'M'],
      [{ letter: 'R', untracked: false }, 'R'],
      [{ letter: 'C', untracked: false }, 'R'],
      [{ letter: 'D', untracked: false }, 'D'],
      [{ letter: '!', untracked: false }, '!'],
      [{ letter: '?', untracked: false }, null],
    ];
    for (const [file, want] of cases) expect(letterOf(file), JSON.stringify(file)).toBe(want);
  });

  it('shows the letter that says more for a file changed on both sides', () => {
    const marks = buildMarks([
      {
        path: 'C:\\p',
        files: [
          entry('added.rs', 'A'),
          entry('added.rs', 'M'),
          entry('gone.rs', 'M'),
          entry('gone.rs', 'D'),
          entry('moved.rs', 'R'),
          entry('moved.rs', 'M'),
          entry('both.rs', '!'),
        ],
      },
    ]);
    expect(marks.letter('C:\\p\\added.rs')).toBe('A');
    expect(marks.letter('C:\\p\\gone.rs')).toBe('D');
    expect(marks.letter('C:\\p\\moved.rs')).toBe('R');
    expect(marks.letter('C:\\p\\both.rs')).toBe('!');
  });

  it('reads a file deleted from git and untracked again as added, and names no row of its own', () => {
    const marks = buildMarks([
      {
        path: 'C:\\p',
        files: [entry('src/back.rs', 'D'), untracked('src/back.rs'), entry('src/gone.rs', 'D')],
      },
    ]);
    expect(marks.letter('C:\\p\\src\\back.rs')).toBe('A');
    expect(marks.letter('C:\\p\\src\\gone.rs')).toBe('D');
    expect(marks.folder('C:\\p\\src')).toBe('changed');
    // Letters and dots only: the rows are the disk's.
    expect(Object.keys(marks).sort()).toEqual(['empty', 'folder', 'letter']);
  });

  it('marks files, the folders above them and untracked folders', () => {
    const marks = buildMarks([
      {
        path: 'C:\\src\\atlas',
        files: [
          entry('crates/pty/src/lib.rs', 'M'),
          untracked('crates/runtime/tests/resize.rs'),
          entry('README.md', 'M'),
          untracked('docs/new/'),
          entry('crates/Old.rs', 'D'),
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
    expect(marks.letter(at('crates/Old.rs'))).toBe('D');
    expect(marks.empty).toBe(false);
    expect(NO_MARKS.letter('x')).toBeNull();
    expect(buildMarks([{ path: 'C:\\src\\atlas', files: [] }]).empty).toBe(true);
  });

  it('lets the deepest checkout speak for its own files', () => {
    const marks = buildMarks([
      { path: 'C:\\p\\vendor\\lib', files: [entry('a.rs', 'M')] },
      {
        path: 'C:\\p',
        files: [
          untracked('vendor/lib/a.rs'),
          entry('b.rs', '!'),
          untracked('vendor/lib/'),
          untracked('tools/'),
        ],
      },
      { path: 'C:\\p\\tools\\gen', files: [] },
    ]);
    expect(marks.letter('C:\\p\\vendor\\lib\\a.rs')).toBe('M');
    expect(marks.folder('C:\\p\\vendor')).toBe('changed');
    expect(marks.letter('C:\\p\\b.rs')).toBe('!');
    // The outer checkout sees the nested one as an untracked folder: its files are not "added".
    expect(marks.letter('C:\\p\\vendor\\lib\\c.rs')).toBeNull();
    expect(marks.folder('C:\\p\\vendor\\lib')).toBe('changed');
    // Inside an untracked folder, a nested checkout's files are its own.
    expect(marks.letter('C:\\p\\tools\\x.rs')).toBe('A');
    expect(marks.letter('C:\\p\\tools\\gen\\y.rs')).toBeNull();
  });
});
