import { describe, expect, it } from 'vitest';
import { change } from './fake';
import { folderAt, ghostsAt, letterAt, marksOf, pathKey, seemsInHead } from './marks';

const TOP = 'C:\\src\\atlas';

describe('marks of the tree', () => {
  it('gives each changed file its letter, both sides as one', () => {
    const marks = marksOf([
      {
        top: TOP,
        files: [
          change('a.txt', { untracked: true, letter: 'A' }),
          change('b.txt', { group: 'staged', letter: 'A' }),
          change('b.txt', { letter: 'M' }),
          change('c.txt', { letter: 'T' }),
          change('d.txt', { group: 'staged', letter: 'R', from: 'old.txt' }),
          change('e.txt', { group: 'staged', letter: 'M' }),
          change('e.txt', { letter: 'D' }),
          change('f.txt', { group: 'conflict', letter: '!' }),
        ],
      },
    ]);
    const at = (p: string) => letterAt(marks, `${TOP}\\${p}`);
    expect([at('a.txt'), at('b.txt'), at('c.txt'), at('d.txt'), at('e.txt'), at('f.txt')]).toEqual([
      'A',
      'A',
      'M',
      'R',
      'D',
      '!',
    ]);
    expect(at('other.txt')).toBeNull();
  });

  it('marks the folders above: changed beats added', () => {
    const marks = marksOf([
      {
        top: TOP,
        files: [
          change('src/new/a.rs', { untracked: true, letter: 'A' }),
          change('src/lib.rs'),
          change('docs/x.md', { untracked: true, letter: 'A' }),
        ],
      },
    ]);
    expect(folderAt(marks, `${TOP}\\src\\new`)).toBe('added');
    expect(folderAt(marks, `${TOP}\\src`)).toBe('changed');
    expect(folderAt(marks, `${TOP}\\docs`)).toBe('added');
    expect(folderAt(marks, TOP)).toBe('changed');
    expect(folderAt(marks, `${TOP}\\tests`)).toBeNull();
  });

  it('marks everything below an untracked folder as added', () => {
    const marks = marksOf([
      { top: TOP, files: [change('assets/', { untracked: true, folder: true, letter: 'A' })] },
    ]);
    expect(letterAt(marks, `${TOP}\\assets\\logo.svg`)).toBe('A');
    expect(folderAt(marks, `${TOP}\\assets`)).toBe('added');
    expect(folderAt(marks, `${TOP}\\assets\\icons`)).toBe('added');
    expect(folderAt(marks, TOP)).toBe('added');
  });

  it('lets the deepest repository speak for its files', () => {
    const nested = `${TOP}\\libs\\billing-sdk`;
    const marks = marksOf([
      // The outer repository sees the inner one as a folder it does not track.
      { top: TOP, files: [change('libs/billing-sdk/', { untracked: true, folder: true, letter: 'A' })] },
      { top: nested, files: [change('src/round.ts')] },
    ]);
    expect(letterAt(marks, `${nested}\\src\\round.ts`)).toBe('M');
    expect(letterAt(marks, `${nested}\\README.md`)).toBeNull();
    expect(folderAt(marks, `${TOP}\\libs`)).toBe('changed');
  });

  it('keeps deleted files as ghosts of their folder, unless they are there again', () => {
    const marks = marksOf([
      {
        top: TOP,
        files: [
          change('src/gone.rs', { letter: 'D' }),
          change('src/staged-gone.rs', { group: 'staged', letter: 'D' }),
          change('src/back.rs', { group: 'staged', letter: 'D' }),
          change('src/back.rs', { untracked: true, letter: 'A' }),
        ],
      },
    ]);
    expect(ghostsAt(marks, `${TOP}\\src`)).toEqual(['gone.rs', 'staged-gone.rs']);
    expect(ghostsAt(marks, TOP)).toEqual([]);
  });

  it('looks paths up whatever their separators and case', () => {
    expect(pathKey('C:\\Src\\Atlas\\')).toBe('c:/src/atlas');
    const marks = marksOf([{ top: 'c:/SRC/atlas', files: [change('README.md')] }]);
    expect(letterAt(marks, 'C:\\src\\Atlas\\readme.md')).toBe('M');
  });
});

describe('what the status says of HEAD', () => {
  it('holds no file that is untracked, in an untracked folder, or only added', () => {
    const files = [
      change('new.txt', { untracked: true, letter: '?' }),
      change('fresh/', { untracked: true, letter: '?' }),
      change('added.txt', { group: 'staged', letter: 'A' }),
      change('kept.txt', { group: 'staged', letter: 'M' }),
    ];
    expect(['new.txt', 'fresh/a.txt', 'added.txt'].map((p) => seemsInHead(files, p))).toEqual([
      false,
      false,
      false,
    ]);
    expect(['kept.txt', 'other.txt'].map((p) => seemsInHead(files, p))).toEqual([true, true]);
  });
});
