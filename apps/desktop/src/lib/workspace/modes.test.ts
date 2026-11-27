// What a file's tab can show, and what it opens in (files-editor.md 2.5).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileKind } from '$lib/ipc/bindings';
import { defaultMode, fileView, modesOf, pickedMode, rememberMode } from './modes';
import { LARGE_TEXT } from './preview';

const stat = (kind: FileKind, size = 10) => ({ kind, size });
const ALL = ['preview', 'edit', 'diff', 'blame'];
const TEXT = ['edit', 'diff', 'blame'];

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
  });
});
afterEach(() => void vi.unstubAllGlobals());

describe('the chips', () => {
  it('of text are Edit, Diff and Blame, with Preview where there is one', () => {
    for (const name of ['main.rs', 'notes.txt', 'Makefile']) expect(modesOf(name, null), name).toEqual(TEXT);
    const previewed = [
      'README.md',
      'files.csv',
      'logo.svg',
      'app.log',
      'events.jsonl',
      'weekly.ipynb',
      'part.obj',
      'scene.gltf',
      'package.json',
      'ci.yaml',
      'Cargo.toml',
      'pom.xml',
      'index.html',
    ];
    for (const name of previewed) expect(modesOf(name, null), name).toEqual(ALL);
  });

  it('are none but the preview where a file is not text', () => {
    const names = ['shot.png', 'clip.mp4', 'doc.pdf', 'plan.docx', 'budget.xlsx', 'a.zip', 'b.epub'];
    for (const name of [...names, 'sans.ttf', 'part.stl', 'part.step', 'tool.exe', 'x.heic'])
      expect(modesOf(name, null), name).toEqual(['preview']);
    expect(modesOf('blob', stat('binary'))).toEqual(['preview']);
  });

  it('of a picture a repository holds are Preview and Diff; of other pictures and kinds, the preview', () => {
    for (const name of ['shot.png', 'photo.jpeg', 'anim.webp'])
      expect(modesOf(name, null, true), name).toEqual(['preview', 'diff']);
    // Pictures the window does not draw itself, and what is not a picture.
    for (const name of ['scan.tiff', 'art.psd', 'clip.mp4', 'doc.pdf'])
      expect(modesOf(name, null, true), name).toEqual(['preview']);
    expect(modesOf('logo.svg', null, true)).toEqual(ALL);
  });

  it('are Edit alone for a text that is read line by line', () => {
    for (const name of ['huge.txt', 'huge.log', 'huge.md', 'huge.json'])
      expect(modesOf(name, stat('text', LARGE_TEXT + 1)), name).toEqual(['edit']);
  });
});

describe('a file opens', () => {
  it('in Edit when it is code, data, or named with a line', () => {
    for (const name of ['main.rs', 'package.json', 'ci.yaml', 'Cargo.toml', 'pom.xml'])
      expect(defaultMode(name, null, false), name).toBe('edit');
    for (const name of ['README.md', 'app.log', 'part.obj', 'index.html', 'weekly.ipynb'])
      expect(defaultMode(name, null, true), name).toBe('edit');
  });

  it('in its preview otherwise, and a page in the browser', () => {
    for (const name of ['README.md', 'files.csv', 'logo.svg', 'app.log', 'shot.png', 'part.stl'])
      expect(defaultMode(name, null, false), name).toBe('preview');
    // An image has no lines.
    expect(defaultMode('shot.png', null, true)).toBe('preview');
    expect(defaultMode('index.html', null, false)).toBe('browser');
    expect(defaultMode('huge.md', stat('markdown', LARGE_TEXT + 1), false)).toBe('edit');
  });

  it('in what the user last picked for its extension, but a page stays a page', () => {
    rememberMode('README.md', 'edit');
    rememberMode('package.json', 'preview');
    expect(defaultMode('docs/OTHER.MD', null, false)).toBe('edit');
    expect(defaultMode('data.json', null, false)).toBe('preview');
    // A line still opens the text.
    expect(defaultMode('data.json', null, true)).toBe('edit');
    rememberMode('index.html', 'edit');
    expect(defaultMode('index.html', null, false)).toBe('browser');
    // Diff and Blame are looked at, not where a file opens; code has no choice to remember.
    rememberMode('notes.csv', 'diff');
    rememberMode('main.rs', 'edit');
    expect([pickedMode('a.csv'), pickedMode('a.rs')]).toEqual([null, null]);
  });

  it('without storage in what the table says', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    rememberMode('README.md', 'edit');
    expect(defaultMode('README.md', null, false)).toBe('preview');
    vi.stubGlobal('localStorage', { getItem: () => '[1]' });
    expect(pickedMode('README.md')).toBeNull();
  });
});

describe('a tab shows', () => {
  const of = (name: string, more: Partial<Parameters<typeof fileView>[0]> = {}) =>
    fileView({ name, stat: null, status: 'loading', asked: undefined, ...more });

  it('what was asked for, else what its file opens in', () => {
    expect(of('main.rs', { asked: 'diff' })).toEqual({ mode: 'diff', modes: TEXT });
    expect(of('README.md').mode).toBe('preview');
    // A stored tab of a page without a mode is its source.
    expect(of('index.html').mode).toBe('edit');
  });

  it('text that was asked for beside the preview it has', () => {
    expect(of('part.step', { asked: 'edit' })).toEqual({ mode: 'edit', modes: ['preview', 'edit'] });
  });

  it('bytes and long texts as what they turned out to be', () => {
    expect(of('main.rs', { status: 'binary', asked: 'edit' })).toEqual({
      mode: 'preview',
      modes: ['preview'],
    });
    expect(of('main.rs', { status: 'tooLarge', asked: 'diff' })).toEqual({ mode: 'edit', modes: ['edit'] });
  });

  it('a text over 20 MB in Edit alone, though a pick without its size asked for the preview of its name', () => {
    const huge = stat('text', LARGE_TEXT + 1);
    for (const name of ['huge.log', 'huge.md', 'huge.csv'])
      expect(of(name, { stat: huge, asked: 'preview' }), name).toEqual({ mode: 'edit', modes: ['edit'] });
    // Its Diff asked for by a row of the Changes panel stays.
    expect(of('huge.log', { stat: huge, asked: 'diff' }).mode).toBe('diff');
  });
});
