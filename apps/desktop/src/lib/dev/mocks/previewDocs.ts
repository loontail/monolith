// DEV ONLY. The previews in the dev mocks: one canned answer per family (a spreadsheet, a
// database, a Parquet file, an archive with a zip-slip name, a document with a remote picture, a
// presentation, a book, a notebook with a JavaScript output, a font, a YAML tree), by the file's
// extension, and a database of many tables (`billing`). A 7z named `vault` has an encrypted header
// and `sealed` encrypted entries, a zip named `secret` encrypted entries; any password but `wrong`
// opens them. Changes inside an archive (moves, renames, deletes, new folders) and its password set,
// changed or removed live on in memory for the run. Placeholders only; nothing here reads a file,
// and no process starts.

import type {
  ArchiveEdit,
  ArchiveEntry,
  ArchiveListing,
  DataPage,
  DataTables,
  DocumentPreview,
  EpubPreview,
  FontPreview,
  NotebookPreview,
} from '$lib/ipc/bindings';
import type { WorkspaceApi } from '$lib/workspace';
import { extensionOf } from '$lib/workspace/preview';
import { okData } from './registry';

type Mocked = Pick<
  WorkspaceApi,
  | 'previewTables'
  | 'previewTablePage'
  | 'previewArchive'
  | 'previewArchiveEntry'
  | 'previewDocument'
  | 'previewPart'
  | 'previewEpub'
  | 'previewEpubChapter'
  | 'previewNotebook'
  | 'previewFont'
  | 'previewTree'
  | 'previewRelease'
  | 'officeStatus'
  | 'officeConvert'
  | 'officeDiscard'
  | 'archiveUnlock'
  | 'archiveLock'
>;

const fail = (code: string) =>
  ({ status: 'error' as const, error: { kind: 'refused', code, message: code } }) as never;

function framed(header: string, body: Uint8Array): ArrayBuffer {
  const h = new TextEncoder().encode(header);
  const out = new Uint8Array(4 + h.length + body.length);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4);
  out.set(body, 4 + h.length);
  return out.buffer;
}

const BUDGET: (string | null)[][] = [
  ['Item', 'Owner', 'Planned', 'Spent', 'Left'],
  ...Array.from({ length: 60 }, (_, i): (string | null)[] => [
    ['Design', 'Build', 'Test', 'Docs'][i % 4] + ` ${Math.floor(i / 4) + 1}`,
    i % 5 === 0 ? null : ['Anna', 'Boris', 'Vera'][i % 3],
    String(400 + i * 35),
    String(120 + ((i * 61) % 400)),
    i === 7 ? "=cmd|' /C calc'!A0" : String(280 + ((i * 17) % 300)),
  ]),
];

const tables = (ext: string): DataTables => {
  if (ext === 'sqlite')
    return {
      format: 'sqlite',
      createdBy: null,
      notes: [{ code: 'walNotRead', count: 0 }],
      tables: [
        {
          name: 'people',
          kind: 'table',
          hidden: false,
          rows: 320,
          columns: [
            { name: 'id', typeName: 'INTEGER', numeric: true },
            { name: 'name', typeName: 'TEXT', numeric: false },
            { name: 'score', typeName: 'REAL', numeric: true },
            { name: 'photo', typeName: 'BLOB', numeric: false },
          ],
        },
        { name: 'tags', kind: 'table', hidden: false, rows: 12, columns: [] },
        { name: 'recent', kind: 'view', hidden: false, rows: null, columns: [] },
      ],
    } as DataTables;
  if (ext === 'parquet')
    return {
      format: 'parquet',
      createdBy: 'parquet-cpp-arrow version 16.1.0',
      notes: [{ code: 'columnsNotShown', count: 1 }],
      tables: [
        {
          name: '',
          kind: 'table',
          hidden: false,
          rows: 2_000_000,
          columns: [
            { name: 'event', typeName: 'INT64', numeric: true },
            { name: 'at', typeName: 'INT64 (TIMESTAMP)', numeric: false },
            { name: 'label', typeName: 'BYTE_ARRAY (UTF8)', numeric: false },
          ],
        },
      ],
    } as DataTables;
  return {
    format: 'xlsx',
    createdBy: null,
    notes: [
      { code: 'cachedValues', count: 0 },
      { code: 'macros', count: 0 },
    ],
    tables: [
      { name: 'Budget', kind: 'sheet', hidden: false, rows: null, columns: [] },
      { name: 'Q4', kind: 'sheet', hidden: false, rows: null, columns: [] },
      { name: 'Lists', kind: 'sheet', hidden: true, rows: null, columns: [] },
    ],
  } as DataTables;
};

/** A database of 33 tables and 3 views: the picker filters it. */
const BILLING_NAMES = [
  'accounts',
  'addresses',
  'audit_log',
  'customers',
  'invoice_lines',
  'invoices',
  'ledger_entries',
  'payments',
  ...Array.from({ length: 25 }, (_, i) => `part_${String(i + 1).padStart(2, '0')}`),
];
const BILLING: DataTables = {
  format: 'sqlite',
  createdBy: null,
  notes: [],
  tables: [
    ...BILLING_NAMES.map((name, i) => ({
      name,
      kind: 'table' as const,
      hidden: false,
      rows: [412, 9120, 1_204_311, 8412, 96_310, 21_904, 203_557, 18_220][i] ?? 40 + i * 7,
      columns: [],
    })),
    ...['v_open_invoices', 'v_overdue', 'v_daily_totals'].map((name) => ({
      name,
      kind: 'view' as const,
      hidden: false,
      rows: null,
      columns: [],
    })),
  ],
};

function billingPage(start: number, count: number): DataPage {
  const all = Array.from({ length: 120 }, (_, i): (string | null)[] => [
    String(5001 + i),
    String(300 + ((i * 7) % 37)),
    `INV-2026-${4410 + i}`,
    ['paid', 'open', 'overdue', 'void'][i % 4],
  ]);
  return {
    columns: [
      { name: 'id', typeName: 'INTEGER', numeric: true },
      { name: 'account_id', typeName: 'INTEGER', numeric: true },
      { name: 'number', typeName: 'TEXT', numeric: false },
      { name: 'status', typeName: 'TEXT', numeric: false },
    ],
    start,
    rows: all.slice(start, start + count),
    totalRows: all.length,
    notes: [],
  };
}

const page = (ext: string, table: number, start: number, count: number): DataPage => {
  if (ext === 'sqlite') {
    const all = Array.from({ length: table === 0 ? 320 : 12 }, (_, i): (string | null)[] => [
      String(i + 1),
      ['Анна', 'Boris', '<b>not markup</b>', "=HYPERLINK('http://example.invalid')"][i % 4],
      i % 6 === 0 ? null : String((i * 37) % 100),
      i % 9 === 0 ? `‹blob, ${200 + i} B›` : null,
    ]);
    return {
      columns: tables(ext).tables[0].columns,
      start,
      rows: all.slice(start, start + count),
      totalRows: all.length,
      notes: [],
    };
  }
  if (ext === 'parquet') {
    const total = 2_000_000;
    const n = Math.min(count, Math.max(0, total - start));
    return {
      columns: tables(ext).tables[0].columns,
      start,
      rows: Array.from({ length: n }, (_, i) => [
        String(start + i),
        `2026-11-24 10:${String(Math.floor((start + i) / 60) % 60).padStart(2, '0')}:${String((start + i) % 60).padStart(2, '0')}`,
        ['click', 'view', 'buy'][(start + i) % 3],
      ]),
      totalRows: total,
      notes: [],
    };
  }
  return {
    columns: ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({ name, typeName: '', numeric: i >= 2 })),
    start,
    rows: table === 0 ? BUDGET.slice(start, start + count) : [],
    totalRows: table === 0 ? BUDGET.length : 0,
    notes: [],
  };
};

const entry = (index: number, path: string, size: number, extra: object = {}) => ({
  index,
  path,
  isDir: false,
  size,
  packed: Math.round(size / 3),
  mtimeMs: 1_764_000_000_000,
  unsafePath: false,
  encrypted: false,
  link: null,
  previewable: true,
  ...extra,
});

const ARCHIVE: ArchiveListing = {
  format: 'zip',
  total: 16,
  unpacked: 4_295_015_000,
  notes: [
    { code: 'unsafePaths', count: 1 },
    { code: 'highRatio', count: 1 },
  ],
  write: 'inPlace',
  encrypted: false,
  namesEncrypted: false,
  entries: [
    entry(0, 'README.md', 1280, { packed: 610 }),
    entry(1, 'src/main.rs', 5230, { packed: 1940 }),
    entry(2, 'src/session.rs', 9310),
    entry(3, 'src/lifecycle.rs', 4120),
    entry(4, 'src/lib/table.rs', 8120),
    entry(5, 'assets/logo.svg', 900, { packed: 410 }),
    entry(6, 'assets/screen.png', 48_200, { packed: 47_900 }),
    entry(7, 'data/usage.csv', 12_400, { packed: 3100 }),
    entry(8, 'data/zeros.bin', 4_294_967_295, { packed: 4_200_000 }),
    entry(9, 'Cargo.toml', 412, { packed: 260 }),
    entry(10, 'secret/keys.txt', 220, { encrypted: true, previewable: false }),
    entry(11, 'latest', 12, { link: 'src/main.rs', previewable: false }),
    entry(12, '../../evil.dll', 40_960, { unsafePath: true }),
    entry(13, 'docs/report.xlsx', 18_000),
    entry(14, 'docs/README.md', 640, { packed: 330 }),
    entry(15, 'assets/data', 120, { packed: 90 }),
  ],
} as ArchiveListing;

/** A signed package: extracted from, never written. */
const PACKAGE: ArchiveListing = {
  format: 'zip',
  total: 6,
  unpacked: 41_200_000,
  notes: [],
  write: 'signed',
  encrypted: false,
  namesEncrypted: false,
  entries: [
    entry(0, 'AndroidManifest.xml', 4100),
    entry(1, 'classes.dex', 8_200_000),
    entry(2, 'resources.arsc', 1_900_000),
    entry(3, 'META-INF/CERT.SF', 2100),
    entry(4, 'lib/arm64-v8a/libapp.so', 12_000_000),
    entry(5, 'res/drawable/icon.png', 4200),
  ],
} as ArchiveListing;

/** A 7z: one solid block, its packed bytes shared out by the entries' sizes; files go into it. */
const SEVEN: ArchiveListing = {
  format: 'sevenZ',
  total: 7,
  unpacked: 3_412_000,
  notes: [],
  write: 'inPlace',
  encrypted: false,
  namesEncrypted: false,
  entries: [
    entry(0, 'backup', 0, { isDir: true, packed: 0, previewable: false }),
    entry(1, 'backup/notes.md', 1280, { packed: 300 }),
    entry(2, 'backup/src/main.rs', 5230, { packed: 1220 }),
    entry(3, 'backup/src/session.rs', 9310, { packed: 2170 }),
    entry(4, 'backup/data/usage.csv', 12_400, { packed: 2890 }),
    entry(5, 'backup/data/events.parquet', 3_380_000, { packed: 788_000 }),
    entry(6, 'backup/Cargo.toml', 3780, { packed: 880 }),
  ],
} as ArchiveListing;

/** Encrypted mocks the user gave the password of, by path. */
const unlocked = new Set<string>();
/** Archives whose password the mocks set (`header`: its names too), or removed (null), by path. */
const relocked = new Map<string, 'header' | 'entries' | null>();
/** The entries of archives changed inside, by path. */
const edited = new Map<string, ArchiveEntry[]>();

/** An encrypted mock: its header too (a 7z `vault`), or its entries (a 7z `sealed`, a zip `secret`). */
const lockOf = (path: string): 'header' | 'entries' | null => {
  const changed = relocked.get(path);
  if (changed !== undefined) return changed;
  const ext = extensionOf(path);
  if (ext === 'zip') return path.includes('secret') ? 'entries' : null;
  if (ext !== '7z') return null;
  return path.includes('vault') ? 'header' : path.includes('sealed') ? 'entries' : null;
};

/** The listing the mocks answer for an archive, by its name. */
export function mockArchive(path: string): ArchiveListing {
  const ext = extensionOf(path);
  const base = ext === '7z' ? SEVEN : ['apk', 'jar'].includes(ext) ? PACKAGE : ARCHIVE;
  const entries = edited.get(path) ?? base.entries;
  const lock = lockOf(path);
  if (!lock) return { ...base, entries, encrypted: false, namesEncrypted: false };
  const open = unlocked.has(path);
  return {
    ...base,
    encrypted: true,
    namesEncrypted: lock === 'header',
    entries: entries.map((e) => (e.isDir ? e : { ...e, encrypted: true, previewable: open })),
  };
}

/** The archive needs its password (an encrypted header, or entries to read). */
export const mockLocked = (path: string): boolean => !!lockOf(path) && !unlocked.has(path);

/** A password set or changed (`names`: a 7z's names too), or removed (null); the new one is kept. */
export function mockRelock(path: string, lock: { names: boolean } | null): void {
  relocked.set(path, lock ? (lock.names && extensionOf(path) === '7z' ? 'header' : 'entries') : null);
  if (lock) unlocked.add(path);
  else unlocked.delete(path);
}

/** What an archive mock is now, to bring it back (Undo of a change or of its password). */
export function mockSnapshot(path: string): () => void {
  const entries = edited.get(path);
  const lock = relocked.get(path);
  const open = unlocked.has(path);
  return () => {
    if (entries) edited.set(path, entries);
    else edited.delete(path);
    if (lock === undefined) relocked.delete(path);
    else relocked.set(path, lock);
    if (open) unlocked.add(path);
    else unlocked.delete(path);
  };
}

const cleanPath = (p: string) => p.replace(/\/+$/u, '');
const parentPathOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const nameOfPath = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const joinPaths = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/**
 * Changes inside an archive, as the core plans them: a move onto files of the same name brings them
 * back (unless `replace`), a folder merges, a taken name of a rename or a new folder is `exists`.
 */
export function mockEdit(
  path: string,
  edits: readonly ArchiveEdit[],
  replace: boolean,
  commit = true,
):
  | { clashes: string[]; kept: string[]; changed: number }
  | { changed: number; replaced: number }
  | { code: string } {
  // The entries as they are stored, before a password's marks.
  const ext = extensionOf(path);
  const stored =
    edited.get(path) ?? (ext === '7z' ? SEVEN : ['apk', 'jar'].includes(ext) ? PACKAGE : ARCHIVE).entries;
  const all = stored.map((e) => ({ ...e }));
  const isFile = (p: string) => all.some((e) => !e.isDir && cleanPath(e.path) === p);
  const isDir = (p: string) =>
    p === '' ||
    all.some((e) => (e.isDir && cleanPath(e.path) === p) || cleanPath(e.path).startsWith(`${p}/`));
  const clashes: string[] = [];
  /** A file and a folder of one name are never merged: what would meet the other kind stays. */
  const stayed: string[] = [];
  let changed = 0;
  const shift = (from: string, to: string) => {
    for (const e of all) {
      const p = cleanPath(e.path);
      if (p !== from && !p.startsWith(`${from}/`)) continue;
      e.path = to + p.slice(from.length) + (e.isDir && e.path.endsWith('/') ? '/' : '');
      changed += 1;
    }
  };
  for (const edit of edits) {
    if (edit.kind === 'delete') {
      for (const p of edit.paths) {
        const before = all.length;
        for (let i = all.length - 1; i >= 0; i--) {
          const q = cleanPath(all[i]?.path ?? '');
          if (q === p || q.startsWith(`${p}/`)) all.splice(i, 1);
        }
        changed += before - all.length;
      }
    } else if (edit.kind === 'newFolder') {
      if (isFile(edit.path) || isDir(edit.path)) return { code: 'exists' };
      const like = all[0] ?? ARCHIVE.entries[0];
      all.push({
        ...like,
        index: all.length,
        path: edit.path,
        isDir: true,
        size: 0,
        packed: 0,
      } as ArchiveEntry);
    } else if (edit.kind === 'rename') {
      const to = joinPaths(parentPathOf(edit.path), edit.name);
      if (isFile(to) || isDir(to)) return { code: 'exists' };
      shift(edit.path, to);
    } else {
      const moves = edit.paths.filter((p) => {
        const to = joinPaths(edit.into, nameOfPath(p));
        const stays = isFile(p) ? isDir(to) : isFile(to);
        if (stays) stayed.push(p);
        return !stays;
      });
      for (const p of moves) {
        const to = joinPaths(edit.into, nameOfPath(p));
        if (isFile(p) && isFile(to)) clashes.push(to);
        for (const e of all) {
          const q = cleanPath(e.path);
          const there = joinPaths(to, q.slice(p.length + 1));
          if (!e.isDir && q.startsWith(`${p}/`) && isFile(there)) clashes.push(there);
        }
      }
      if ((clashes.length > 0 || stayed.length > 0) && !replace) continue;
      for (const c of clashes) {
        const at = all.findIndex((e) => !e.isDir && cleanPath(e.path) === c);
        if (at >= 0) all.splice(at, 1);
      }
      for (const p of moves) shift(p, joinPaths(edit.into, nameOfPath(p)));
    }
  }
  if ((clashes.length > 0 || stayed.length > 0) && !replace) {
    const moved = edits.flatMap((e) => (e.kind === 'move' ? e.paths : [])).length - stayed.length;
    return { clashes, kept: stayed, changed: Math.max(0, moved) };
  }
  // A folder twice after a merge stays once; the places are the listing's order again.
  const seen = new Set<string>();
  const kept = all.filter((e) => {
    const k = `${e.isDir ? 'd' : 'f'}${cleanPath(e.path)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!commit) return { changed, replaced: clashes.length };
  edited.set(
    path,
    kept.map((e, index) => ({ ...e, index })),
  );
  return { changed, replaced: clashes.length };
}

const README = `# source

Sample sources for the preview tests: a runtime that starts one session and waits for it to end.

## Layout

- \`src/\`: the runtime and its session
- \`data/\`: usage figures, and a large file of zeros
- \`assets/\`: the logo and a screenshot
`;

const MAIN_RS = `use std::process::ExitCode;

mod lifecycle;
mod session;

/// Starts one session and waits for it to end.
fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(program) = args.first() else {
        eprintln!("usage: runtime <program>");
        return ExitCode::from(2);
    };
    let session = session::Session::spawn(program, 80, 24);
    match session.and_then(|s| s.wait()) {
        Ok(_) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
`;

/** The file a preview reads: an archive entry's address (`archive|index`) names the entry. */
function fileOf(path: string): string {
  const at = path.lastIndexOf('|');
  if (at < 0) return path;
  return mockArchive(path.slice(0, at)).entries[Number(path.slice(at + 1))]?.path ?? path;
}

/** An entry's bytes, as the core unpacks them. */
function entryBody(path: string): { view: 'text' | 'image' | 'hex'; mime: string; body: Uint8Array } {
  const text = (s: string) => ({ view: 'text' as const, mime: '', body: new TextEncoder().encode(s) });
  if (path.endsWith('.bin') || path.endsWith('.dex') || path.endsWith('.so') || path.endsWith('.arsc'))
    return {
      view: 'hex',
      mime: '',
      body: new Uint8Array(Array.from({ length: 512 }, (_, i) => (i * 7) & 0xff)),
    };
  if (path.endsWith('.svg') || path.endsWith('.png'))
    return {
      view: 'image',
      mime: 'image/svg+xml',
      body: new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="96"><rect width="160" height="96" rx="12" fill="#1e293b"/><circle cx="48" cy="48" r="28" fill="#10b981"/><rect x="88" y="30" width="52" height="10" rx="5" fill="#94a3b8"/><rect x="88" y="54" width="36" height="10" rx="5" fill="#64748b"/></svg>',
      ),
    };
  if (path === 'README.md') return text(README);
  if (path.endsWith('main.rs')) return text(MAIN_RS);
  if (path.endsWith('.rs')) return text('pub fn run() {\n    println!("hello from the archive");\n}\n');
  if (path.endsWith('.csv')) return text('day,project,chats\n2026-11-02,atlas,14\n2026-11-03,web-admin,5\n');
  if (path.endsWith('.toml'))
    return text('[package]\nname = "runtime"\nversion = "0.1.0"\nedition = "2024"\n');
  return text(`# ${path}\n\nPlaceholder text.\n`);
}

const run = (text: string, extra: object = {}) => ({
  text,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  mono: false,
  href: null,
  ...extra,
});

const para = (...runs: ReturnType<typeof run>[]) => ({
  t: 'paragraph' as const,
  align: 'start' as const,
  runs,
});
const cell = (text: string, extra: object = {}) => ({
  blocks: [para(run(text))],
  colspan: 1,
  rowspan: 1,
  ...extra,
});

const DOC: DocumentPreview = {
  format: 'docx',
  title: 'Release plan',
  author: 'Somebody',
  sections: [
    {
      title: null,
      hidden: false,
      blocks: [
        { t: 'heading', level: 1, runs: [run('Release plan')] },
        para(
          run('The release has '),
          run('three parts', { bold: true }),
          run('. Details are on '),
          run('the site', { href: 'https://example.com/plan' }),
          run('; the build command is '),
          run('pnpm build', { mono: true }),
          run('[1].'),
        ),
        { t: 'listItem', level: 0, marker: '1.', runs: [run('Freeze the branch')] },
        { t: 'listItem', level: 1, marker: 'a.', runs: [run('tag the candidate')] },
        { t: 'listItem', level: 0, marker: '2.', runs: [run('Run the gate')] },
        { t: 'listItem', level: 0, marker: '', runs: [run('Announce', { italic: true })] },
        {
          t: 'table',
          rows: [
            [cell('Step', { colspan: 2 }), cell('Owner')],
            [cell('Build'), cell('nightly'), cell('Anna', { rowspan: 2 })],
            [cell('Test'), cell('weekly')],
          ],
        },
        { t: 'image', part: 'word/media/image1.png', alt: 'A chart', width: 320, height: 180 },
        { t: 'remoteImage', address: 'http://track.example.invalid/pixel.png?id=42' },
      ],
      footnotes: [para(run('From the repository root.'))],
    },
  ],
  notes: [
    { code: 'remoteBlocked', count: 1 },
    { code: 'deletedText', count: 2 },
  ],
} as DocumentPreview;

const DECK: DocumentPreview = {
  format: 'pptx',
  title: 'Quarter review',
  author: null,
  sections: [
    {
      title: 'Quarter review',
      hidden: false,
      blocks: [para(run('Autumn'))],
      footnotes: [],
    },
    {
      title: 'What changed',
      hidden: false,
      blocks: [
        { t: 'listItem', level: 0, marker: '', runs: [run('Previews of office files')] },
        { t: 'listItem', level: 1, marker: '', runs: [run('read-only, parsed in Rust')] },
        { t: 'listItem', level: 0, marker: '', runs: [run('Notebooks')] },
      ],
      footnotes: [para(run('Mention the caps.'))],
    },
    { title: 'Backup', hidden: true, blocks: [para(run('Numbers'))], footnotes: [] },
  ],
  notes: [{ code: 'imagesNotShown', count: 1 }],
} as DocumentPreview;

const BOOK: EpubPreview = {
  title: 'A short book',
  authors: ['An Author'],
  language: 'en',
  publisher: null,
  chapters: [
    { part: 'text/cover.xhtml', title: null, depth: 0 },
    { part: 'text/one.xhtml', title: 'The first chapter', depth: 0 },
    { part: 'text/one-a.xhtml', title: 'A part of it', depth: 1 },
    { part: 'text/two.xhtml', title: 'The second chapter', depth: 0 },
  ],
  notes: [{ code: 'activeBlocked', count: 1 }],
};

const ESC = String.fromCharCode(27);

const NOTEBOOK: NotebookPreview = {
  language: 'python',
  kernel: 'Python 3 (ipykernel)',
  cells: [
    {
      kind: 'markdown',
      source: '# Weekly numbers\n\nThe mean is $\\bar{x} = \\frac{1}{n}\\sum x_i$.',
      executionCount: null,
      outputs: [],
      attachments: [],
    },
    {
      kind: 'code',
      source: 'import pandas as pd\n\ndf = pd.read_csv("files.csv")\ndf.head(3)',
      executionCount: 1,
      outputs: [
        { t: 'stream', error: true, text: 'warning: 2 rows skipped\n' },
        {
          t: 'data',
          executionCount: 1,
          text: '   id      name  size\n0   1  file-001     0\n1   2  file-002    37\n2   3  file-003    74',
          markdown: null,
          latex: null,
          image: null,
          svg: null,
          html: '<table><tr><th>id</th><th>name</th></tr><tr><td>1</td><td>file-001</td></tr></table>',
          json: null,
          blocked: [],
        },
      ],
      attachments: [],
    },
    {
      kind: 'code',
      source: 'display(Javascript("alert(1)"))',
      executionCount: 2,
      outputs: [
        {
          t: 'data',
          executionCount: null,
          text: '<IPython.core.display.Javascript object>',
          markdown: null,
          latex: null,
          image: null,
          svg: null,
          html: null,
          json: null,
          blocked: ['application/javascript'],
        },
      ],
      attachments: [],
    },
    {
      kind: 'code',
      source: 'plot(df)',
      executionCount: 3,
      outputs: [
        {
          t: 'data',
          executionCount: null,
          text: null,
          markdown: null,
          latex: null,
          image: null,
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="120"><script>document.title="ran"</script><g fill="#3b82f6"><rect x="10" y="60" width="60" height="50"/><rect x="90" y="30" width="60" height="80"/><rect x="170" y="10" width="60" height="100"/><rect x="250" y="45" width="60" height="65"/></g></svg>',
          html: null,
          json: null,
          blocked: [],
        },
      ],
      attachments: [],
    },
    {
      kind: 'code',
      source: 'df["missing"]',
      executionCount: 4,
      outputs: [
        {
          t: 'error',
          name: 'KeyError',
          value: "'missing'",
          traceback: `${ESC}[0;31m---------------------------------------${ESC}[0m\n${ESC}[0;31mKeyError${ESC}[0m                Traceback (most recent call last)\n${ESC}[0;32m<ipython-input-4>${ESC}[0m in ${ESC}[0;36m<module>${ESC}[0;34m()${ESC}[0m\n${ESC}[0;31mKeyError${ESC}[0m: 'missing'`,
        },
      ],
      attachments: [],
    },
  ],
  notes: [{ code: 'activeBlocked', count: 1 }],
} as NotebookPreview;

const FONT: FontPreview = {
  format: 'TrueType',
  notes: [],
  faces: [
    {
      family: 'Example Sans',
      subfamily: 'Regular',
      fullName: 'Example Sans Regular',
      postscriptName: 'ExampleSans-Regular',
      version: 'Version 1.002',
      copyright: 'Copyright 2026 The Example Sans Authors',
      trademark: null,
      manufacturer: 'Example Foundry',
      designer: 'Somebody',
      license:
        'This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at the address below.',
      licenseUrl: 'https://openfontlicense.org',
      glyphs: 1423,
      unitsPerEm: 1000,
      weight: 400,
      italic: false,
      monospaced: false,
      axes: [],
      characters: 654,
      ranges: [
        { first: 0x20, last: 0x7e },
        { first: 0x410, last: 0x44f },
      ],
    },
  ],
};

const TREE = {
  name: 'ci',
  on: { push: { branches: ['main'] }, pull_request: null },
  jobs: {
    gate: { 'runs-on': 'windows-latest', steps: [{ uses: 'actions/checkout@v4' }, { run: 'pnpm check' }] },
  },
};

export const PREVIEW_DOCS: Mocked = {
  previewTables: async (_root, path) =>
    path.includes('damaged')
      ? fail('damaged')
      : (okData(path.includes('billing') ? BILLING : tables(extensionOf(fileOf(path)))) as never),
  previewTablePage: async (_root, path, table, start, count) =>
    okData(
      path.includes('billing')
        ? billingPage(start, count)
        : page(extensionOf(fileOf(path)), table, start, count),
    ) as never,
  previewArchive: async (_root, path) =>
    lockOf(path) === 'header' && mockLocked(path) ? fail('encrypted') : (okData(mockArchive(path)) as never),
  previewArchiveEntry: async (_root, path, index) => {
    const at = mockArchive(path).entries[index];
    if (!at) return fail('notFound');
    if (mockLocked(path)) return fail('encrypted');
    if (at.size > 16 * 1024 * 1024) return fail('tooLarge');
    const { view, mime, body } = entryBody(at.path);
    const header = { view, mime, size: body.length, encoding: view === 'text' ? 'UTF-8' : null };
    return okData(framed(JSON.stringify(header), body)) as never;
  },
  previewDocument: async (_root, path) =>
    path.includes('locked')
      ? fail('encrypted')
      : (okData(extensionOf(fileOf(path)) === 'pptx' ? DECK : DOC) as never),
  previewPart: async () =>
    okData(
      framed(
        'image/svg+xml',
        new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#e2e8f0"/><g fill="#3b82f6"><rect x="30" y="90" width="50" height="70"/><rect x="110" y="50" width="50" height="110"/><rect x="190" y="70" width="50" height="90"/></g></svg>',
        ),
      ),
    ) as never,
  previewEpub: async () => okData(BOOK) as never,
  previewEpubChapter: async () => okData(new ArrayBuffer(0)) as never,
  previewNotebook: async () => okData(NOTEBOOK) as never,
  previewFont: async () => okData(FONT) as never,
  previewTree: async () => okData(JSON.stringify(TREE)) as never,
  previewRelease: async () => okData(null) as never,
  archiveUnlock: async (_root, path, password) => {
    if (!lockOf(path) && !['zip', '7z'].includes(extensionOf(path))) return fail('unsupported');
    if (password === 'wrong') return okData(false) as never;
    unlocked.add(path);
    return okData(true) as never;
  },
  archiveLock: async (_root, path) => {
    unlocked.delete(path);
    return okData(null) as never;
  },
  // No LibreOffice in the mocks, and nothing to start.
  officeStatus: async () => okData({ installed: false }) as never,
  officeConvert: async () => fail('notInstalled'),
  officeDiscard: async () => okData(null) as never,
};
