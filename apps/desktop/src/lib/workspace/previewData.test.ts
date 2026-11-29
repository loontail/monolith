import { describe, expect, it, vi } from 'vitest';
import { formatBytes } from '$lib/chat/composer';
import { en } from '$lib/i18n/en';
import type { ArchiveEntry, PreviewNoteCode } from '$lib/ipc/bindings';
import { hasSource, hasTree, viewerOf } from './preview';
import {
  archiveRows,
  archiveTree,
  characters,
  covers,
  hexDump,
  mergeNotes,
  MAX_SCROLL,
  noteKey,
  pictureBlob,
  problemKey,
  scrollRows,
  unframe,
  unframeEntry,
} from './previewData';
import { PreviewTabs } from './previewTabs';

describe('which view opens a W5-05 file', () => {
  it('by name', () => {
    const cases: [string, string | null][] = [
      ['a.xlsx', 'data'],
      ['a.XLS', 'data'],
      ['a.ods', 'data'],
      ['a.parquet', 'data'],
      ['app.sqlite3', 'data'],
      ['a.zip', 'archive'],
      ['pkg.whl', 'archive'],
      ['src.tar.gz', 'archive'],
      ['a.txz', 'archive'],
      ['a.docx', 'document'],
      ['a.pptx', 'document'],
      ['a.odt', 'document'],
      ['a.doc', 'office'],
      ['a.rtf', 'office'],
      ['a.epub', 'epub'],
      ['a.ipynb', 'notebook'],
      ['a.woff2', 'font'],
      ['a.ttc', 'font'],
      ['a.tiff', 'picture'],
      ['a.psd', 'picture'],
      ['a.exr', 'picture'],
      // Formats without a permissive reader open with their own app.
      ['a.heic', 'external'],
      ['a.7z', 'external'],
      ['a.rar', 'external'],
      ['a.bz2', 'external'],
      // Text stays in the editor; the tree is asked for.
      ['a.yaml', null],
      ['Cargo.toml', null],
      ['a.xml', null],
    ];
    for (const [name, viewer] of cases) expect(viewerOf(name), name).toBe(viewer);
    expect(hasTree('a.yml')).toBe(true);
    expect(hasTree('a.yml', 9 * 1024 * 1024)).toBe(false);
    expect(hasTree('a.json')).toBe(false);
  });

  it('by the first bytes when the name says nothing', () => {
    expect(viewerOf('cache', { kind: 'table', size: 10 })).toBe('data');
    expect(viewerOf('cache.db')).toBe('data');
    expect(viewerOf('cache.db', { kind: 'table', size: 10 })).toBe('data');
    // A .db that is no SQLite: bytes no viewer reads (Explorer, and its bytes on a click).
    expect(viewerOf('Thumbs.db', { kind: 'binary', size: 10 })).toBe('external');
    expect(viewerOf('blob', { kind: 'archive', size: 10 })).toBe('archive');
    expect(viewerOf('blob', { kind: 'document', size: 10 })).toBe('external');
  });

  it('a notebook is also text', () => {
    expect(hasSource('notebook')).toBe(true);
    expect(hasSource('tree')).toBe(true);
    expect(hasSource('document')).toBe(false);
  });
});

describe('framed bodies', () => {
  const frame = (header: string, body: number[]) => {
    const h = new TextEncoder().encode(header);
    const out = new Uint8Array(4 + h.length + body.length);
    new DataView(out.buffer).setUint32(0, h.length, true);
    out.set(h, 4);
    out.set(body, 4 + h.length);
    return out.buffer;
  };

  it('a header and the rest', () => {
    expect(unframe(frame('image/png', [1, 2]))).toEqual({
      header: 'image/png',
      body: new Uint8Array([1, 2]),
    });
    expect(unframeEntry(frame('{"view":"text"}', [65]))?.header.view).toBe('text');
    expect(unframeEntry(frame('not json', []))).toBeNull();
    expect(unframe(new ArrayBuffer(2))).toBeNull();
    const lies = frame('x', []);
    new DataView(lies).setUint32(0, 99, true);
    expect(unframe(lies)).toBeNull();
  });

  it('only picture types become a blob', () => {
    const body = new Uint8Array([1]);
    expect(pictureBlob('image/png', body)?.type).toBe('image/png');
    for (const mime of ['text/html', 'image/svg', 'application/pdf', 'text/css', ''])
      expect(pictureBlob(mime, body), mime).toBeNull();
  });
});

describe('words', () => {
  it('every note and problem code has its text', () => {
    const codes: PreviewNoteCode[] = [
      'truncated',
      'unreadable',
      'remoteBlocked',
      'activeBlocked',
      'macros',
      'imagesNotShown',
      'deletedText',
      'unsafePaths',
      'highRatio',
      'walNotRead',
      'cachedValues',
      'columnsNotShown',
      'firstFaceOnly',
      'commentsNotShown',
    ];
    for (const code of codes) expect(en[noteKey({ code, count: 1 })], code).toBeTruthy();
    for (const code of [
      'tooLarge',
      'damaged',
      'encrypted',
      'unsupported',
      'notFound',
      'inUse',
      'denied',
      null,
    ])
      expect(en[problemKey(code)], String(code)).toBeTruthy();
    expect(problemKey('denied')).toBe('preview.problem.other');
  });

  it('a note a file and its table both give is one, with the counts added', () => {
    // Parquet: a column of a type not read (the file) and a column that could not be read (the page).
    expect(
      mergeNotes(
        [
          { code: 'columnsNotShown', count: 1 },
          { code: 'walNotRead', count: 0 },
        ],
        [
          { code: 'truncated', count: 0 },
          { code: 'columnsNotShown', count: 2 },
        ],
      ),
    ).toEqual([
      { code: 'columnsNotShown', count: 3 },
      { code: 'walNotRead', count: 0 },
      { code: 'truncated', count: 0 },
    ]);
    expect(mergeNotes([], [])).toEqual([]);
  });
});

describe('the grid', () => {
  it('draws the rows in view', () => {
    expect(scrollRows(0, 26, 0, 400)).toMatchObject({ from: 0, to: 0, height: 0 });
    expect(scrollRows(100, 26, 0, 260)).toMatchObject({ from: 0, to: 20, top: 0, height: 2600 });
    const mid = scrollRows(1000, 26, 2600, 260);
    expect(mid).toMatchObject({ from: 90, to: 120, top: 90 * 26 });
  });

  it('reaches the last row of a table taller than the browser draws', () => {
    const total = 50_000_000;
    const first = scrollRows(total, 26, 0, 520);
    expect(first.height).toBe(MAX_SCROLL);
    expect(first.from).toBe(0);
    const last = scrollRows(total, 26, MAX_SCROLL - 520, 520);
    expect(last.to).toBe(total);
    // The last row ends at the bottom of the scroll area.
    expect(last.top + (total - last.from) * 26).toBeCloseTo(MAX_SCROLL, 0);
    expect(scrollRows(total, 26, MAX_SCROLL * 2, 520).to).toBe(total);
  });

  /**
   * Where the last row ends, from the top of the rows' own view, at the end of the scroll: the grid
   * is a header of 26 over the rows, then the scroll area (`height`) and its room.
   */
  function lastRowEnd(total: number, clientHeight: number, room: number): { end: number; view: number } {
    const header = 26;
    const view = clientHeight - header;
    const first = scrollRows(total, 26, 0, view, room);
    const scrollTop = header + first.height + room - clientHeight;
    const s = scrollRows(total, 26, scrollTop, view, room);
    expect(s.to).toBe(total);
    // Rows are drawn at `top` in the scroll area, which starts under the header.
    return { end: header + s.top + (total - s.from) * 26 - scrollTop - header, view };
  }

  it('scrolled to the end, the last row is in view, above the floating bar’s room', () => {
    // people.sqlite: 320 rows in a grid of 778 px with the table picker's room.
    const withBar = lastRowEnd(320, 778, 72);
    expect(withBar.end).toBe(withBar.view - 72);
    // files.csv: no bar, the last row ends at the bottom.
    const plain = lastRowEnd(240, 778, 0);
    expect(plain.end).toBe(plain.view);
    // Taller than the browser draws: the same.
    const big = lastRowEnd(50_000_000, 778, 72);
    expect(big.end).toBeCloseTo(big.view - 72, 0);
    // Fewer rows than fill the view: nothing scrolls.
    expect(scrollRows(3, 26, 0, 700, 72)).toMatchObject({ from: 0, to: 3, top: 0 });
  });
});

describe('archives', () => {
  const entry = (path: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry =>
    ({
      index: 0,
      path,
      isDir: false,
      size: 1,
      packed: 1,
      mtimeMs: null,
      unsafePath: false,
      encrypted: false,
      link: null,
      previewable: true,
      ...extra,
    }) as ArchiveEntry;

  it('a tree of folders and files, folders first, open as asked', () => {
    const tree = archiveTree([
      entry('src/', { isDir: true }),
      entry('src/b.rs'),
      entry('src/deep/c.rs'),
      entry('a.txt'),
      entry('../up'),
      entry('empty/', { isDir: true }),
    ]);
    const seen = (rows: ReturnType<typeof archiveRows>) =>
      rows.map((r) => `${'  '.repeat(r.depth)}${r.node.name}`);
    expect(seen(archiveRows(tree, new Set(), ''))).toEqual(['..', 'empty', 'src', 'a.txt']);
    expect(seen(archiveRows(tree, new Set(['src', 'src/deep', '..']), ''))).toEqual([
      '..',
      '  up',
      'empty',
      'src',
      '  deep',
      '    c.rs',
      '  b.rs',
      'a.txt',
    ]);
    expect(archiveRows(tree, new Set(), '').find((r) => r.node.name === 'a.txt')?.node.entry?.path).toBe(
      'a.txt',
    );
  });

  it('a filter keeps the files whose path holds it, and opens the way to them', () => {
    const tree = archiveTree([entry('src/B.rs'), entry('src/x.ts'), entry('a.txt'), entry('lib/b2.rs')]);
    const rows = archiveRows(tree, new Set(), ' b.R ');
    expect(rows.map((r) => [r.node.path, r.depth, r.open])).toEqual([
      ['src', 0, true],
      ['src/B.rs', 1, false],
    ]);
    expect(archiveRows(tree, new Set(), 'nothing')).toEqual([]);
  });

  it('a path that is there twice, or a file and a folder of one name, keep rows of their own', () => {
    // A tar appended to twice, and a zip that names `doc` as a file and as a folder.
    const tree = archiveTree([
      entry('file.txt', { index: 0 }),
      entry('file.txt', { index: 1 }),
      entry('doc', { index: 2 }),
      entry('doc/a.md', { index: 3 }),
      entry('my dir/b.md', { index: 4 }),
    ]);
    const rows = archiveRows(tree, new Set(['doc', 'my dir']), '');
    expect(rows.map((r) => [r.node.id, r.node.path])).toEqual([
      ['ddoc', 'doc'],
      ['e3', 'doc/a.md'],
      ['dmy dir', 'my dir'],
      ['e4', 'my dir/b.md'],
      ['e2', 'doc'],
      ['e0', 'file.txt'],
      ['e1', 'file.txt'],
    ]);
    expect(new Set(rows.map((r) => r.node.id)).size).toBe(rows.length);
    // A filter lists both copies too.
    expect(archiveRows(tree, new Set(), 'file').map((r) => r.node.id)).toEqual(['e0', 'e1']);
  });

  it('sizes go on to gigabytes (an entry that unpacks to 4 GB)', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(88 * 1024)).toBe('88 KB');
    expect(formatBytes(1023.9 * 1024 * 1024)).toBe('1023.9 MB');
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
    expect(formatBytes(4_300_000_000)).toBe('4.0 GB');
  });

  it('bytes in rows of sixteen', () => {
    const dump = hexDump(new Uint8Array([0x41, 0, 0xff, ...new Array(14).fill(0x7a)]));
    const [a, b] = dump.split('\n');
    expect(a).toMatch(/^00000000 {2}41 00 ff 7a/u);
    expect(a.endsWith('A..zzzzzzzzzzzzz')).toBe(true);
    expect(b).toMatch(/^00000010 {2}7a /u);
  });
});

describe('fonts', () => {
  const latin = [{ first: 0x20, last: 0x7e }];
  it('covers a sample, and lists what draws', () => {
    expect(covers(latin, 'Quick brown')).toBe(true);
    expect(covers(latin, 'Щ')).toBe(false);
    expect(characters([{ first: 0, last: 0x23 }], 10)).toEqual(['!', '"', '#']);
    // Surrogates, bidi controls and the like are never drawn; the list stops at its limit.
    expect(characters([{ first: 0x2000, last: 0x2030 }], 99)).toHaveLength(0x2028 - 0x2010 + 1);
    expect(characters([{ first: 0xd800, last: 0xdfff }], 99)).toEqual([]);
    expect(characters([{ first: 0x21, last: 0x10ffff }], 500)).toHaveLength(500);
  });
});

describe('what a preview tab keeps', () => {
  it('memo and release by tab', () => {
    const tabs = new PreviewTabs();
    const gone = vi.fn();
    tabs.set('a', 'table', 3);
    tabs.onClose('a', 'data', gone);
    expect(tabs.get('a', 'table')).toBe(3);
    tabs.sweep(new Set(['a', 'b']));
    expect(gone).not.toHaveBeenCalled();
    tabs.sweep(new Set(['b']));
    expect(gone).toHaveBeenCalledOnce();
    expect(tabs.get('a', 'table')).toBeUndefined();
    tabs.sweep(new Set());
    expect(gone).toHaveBeenCalledOnce();
  });

  it('a new release under a key runs the old one, and finish runs it once', () => {
    const tabs = new PreviewTabs();
    const first = vi.fn();
    const second = vi.fn();
    tabs.onClose('a', 'pdf', first);
    tabs.onClose('a', 'pdf', second);
    expect(first).toHaveBeenCalledOnce();
    tabs.finish('a', 'pdf');
    tabs.finish('a', 'pdf');
    tabs.sweep(new Set());
    expect(second).toHaveBeenCalledOnce();
  });
});
