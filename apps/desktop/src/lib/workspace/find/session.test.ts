import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FileVersion,
  ReplaceFile,
  RootInfo,
  SearchEvent_Serialize,
  SearchOptions,
  SearchOverlay,
  SearchSummary_Serialize,
} from '$lib/ipc/bindings';
import type { RecentSearch } from './history';
import type { FoundFile } from './merge';
import { type FindApi, type FindEditor, FindSession, REPLACE_FILES, type Replaced } from './session.svelte';

const ROOT = { id: 'r1', path: 'C:\\src\\p', kind: 'project', readOnly: false } as RootInfo;

const summary = (over: Partial<SearchSummary_Serialize> = {}): SearchSummary_Serialize => ({
  files: 0,
  lines: 0,
  matches: 0,
  searched: 1,
  skippedLarge: 0,
  skippedRemote: 0,
  limitHit: false,
  cancelled: false,
  elapsedMs: 1,
  firstMs: 1,
  error: null,
  ...over,
});

/** A folder of texts the fake core searches line by line (a literal, case aside). */
class FakeCore {
  texts = new Map<string, string>();
  searches: { options: SearchOptions; overlays: SearchOverlay[] }[] = [];
  cancelled: number[] = [];
  undone: number[] = [];
  replaced: { files: ReplaceFile[]; replacement: string; preserve: boolean }[] = [];
  /** Hold every search's answer until `finish` (a slow core). */
  hold = false;
  #held: (() => void)[] = [];
  #next = 1;

  version(path: string) {
    const text = this.texts.get(path) ?? '';
    return { size: text.length, mtimeMs: 0, tag: text, sha256: text };
  }

  found(path: string, text: string, pattern: string): FoundFile | null {
    const lines = text.split('\n').flatMap((line, i) => {
      const at = line.toLowerCase().indexOf(pattern.toLowerCase());
      return at < 0
        ? []
        : [
            {
              line: i + 1,
              preview: line,
              previewStart: 0,
              cutBefore: false,
              matches: [{ start: at, end: at + pattern.length }],
            },
          ];
    });
    return lines.length
      ? {
          path,
          version: this.version(path),
          lines,
          context: [],
          overlay: false,
          guarded: path === '.mcp.json',
          lossy: false,
        }
      : null;
  }

  finish(): void {
    for (const go of this.#held.splice(0)) go();
  }

  api: FindApi = {
    searchRoot: async (_root, options, overlays, on) => {
      this.searches.push({ options, overlays });
      if (options.pattern.includes('(')) return { error: 'invalidPattern', reason: 'unclosed group' };
      if (options.include.some((g) => g.endsWith('[')))
        return { error: 'invalidInclude', reason: 'unclosed class' };
      const id = this.#next++;
      const go = () => {
        const over = new Map(overlays.map((o) => [o.path, o.text]));
        const names = options.only ?? [...this.texts.keys()];
        const files = names.flatMap((p) => {
          const text = over.get(p) ?? this.texts.get(p);
          const f = text === undefined ? null : this.found(p, text, options.pattern);
          return f ? [{ ...f, overlay: over.has(p), version: over.has(p) ? null : f.version }] : [];
        });
        for (const f of files) on({ kind: 'files', files: [f] } satisfies SearchEvent_Serialize);
        on({ kind: 'done', summary: summary({ files: files.length }) });
      };
      if (this.hold) this.#held.push(go);
      else queueMicrotask(go);
      return { id };
    },
    wsSearchCancel: async (id) => {
      this.cancelled.push(id);
      return { status: 'ok', data: null };
    },
    wsQuickOpen: async (_root, query) => ({
      status: 'ok',
      data: {
        items: [...this.texts.keys()]
          .filter((p) => p.includes(query))
          .map((path) => ({ path, isDir: false, positions: [] })),
        indexed: this.texts.size,
        complete: true,
        truncated: false,
      },
    }),
    wsReplace: async (_root, options, replacement, preserve, files) => {
      this.replaced.push({ files, replacement, preserve });
      return {
        status: 'ok',
        data: {
          outcomes: files.map((f) => {
            const now = this.texts.get(f.path) ?? '';
            if (now !== f.version.tag) return { path: f.path, replaced: 0, error: 'conflict', version: null };
            const lines = now.split('\n');
            let n = 0;
            for (const l of f.lines) {
              const parts = (lines[l - 1] ?? '').split(options.pattern);
              n += parts.length - 1;
              lines[l - 1] = parts.join(replacement);
            }
            this.texts.set(f.path, lines.join('\n'));
            return { path: f.path, replaced: n, error: null, version: this.version(f.path) };
          }),
          undo: 7,
        },
      };
    },
    wsReplaceUndo: async (undo) => {
      this.undone.push(undo);
      return { status: 'ok', data: [] };
    },
    wsReplaceText: async (options, replacement, _preserve, text, lines) => {
      const all = text.split('\n');
      let n = 0;
      for (const l of lines) {
        const parts = (all[l - 1] ?? '').split(options.pattern);
        n += parts.length - 1;
        all[l - 1] = parts.join(replacement);
      }
      return { status: 'ok', data: { text: all.join('\n'), replaced: n } };
    },
  } as FindApi;
}

/** An editor over a text, with the way back; clean, it is the version of its text (as the fake core makes them). */
class FakeEditor implements FindEditor {
  dirty = false;
  constructor(public value: string) {}
  text(): string {
    return this.value;
  }
  clean(): FileVersion | null {
    return this.dirty ? null : { size: this.value.length, mtimeMs: 0, tag: this.value, sha256: this.value };
  }
  replace(next: string): () => boolean {
    const before = this.value;
    this.value = next;
    return () => {
      if (this.value !== next) return false;
      this.value = before;
      return true;
    };
  }
}

function setup() {
  const core = new FakeCore();
  const editors = new Map<string, FakeEditor>();
  const dirty = new Map<string, string>();
  const said: Replaced[] = [];
  const undone: number[] = [];
  const remembered: RecentSearch[] = [];
  const session = new FindSession(ROOT.path, {
    api: core.api,
    overlays: () => [...dirty].map(([path, text]) => ({ path, text })),
    openPaths: () => [...editors.keys()],
    editor: (_root, path) => editors.get(path) ?? null,
    blocked: (_root, f) => (f.guarded ? 'guarded' : null),
    replaced: (what) => said.push(what),
    undone: (what) => undone.push(what.conflicts),
    remember: (entry) => remembered.push(entry),
  });
  session.setRoot(ROOT);
  return { core, editors, dirty, said, undone, remembered, session };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
};

describe('find in files, one folder', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('searches after a pause, at once on Enter, and a new search cancels the old one', async () => {
    const { core, session } = setup();
    core.texts.set('a.rs', 'needle\nhay');
    session.query = 'nee';
    session.edited();
    expect(session.status).toBe('waiting');
    await vi.advanceTimersByTimeAsync(249);
    expect(core.searches).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(core.searches).toHaveLength(1);
    expect(session.status).toBe('done');
    expect(session.files.map((f) => f.path)).toEqual(['a.rs']);
    expect(session.names.map((n) => n.path)).toEqual([]);
    expect(session.upToDate).toBe(true);
    // A slow search is cancelled by the next one.
    core.hold = true;
    session.query = 'needle';
    void session.run();
    await settle();
    session.query = 'hay';
    void session.run();
    await settle();
    expect(core.cancelled).toEqual([2]);
    core.finish();
    await settle();
    expect(session.files[0]?.lines[0]?.line).toBe(2);
    // An empty field: the tree again.
    session.query = '';
    session.edited();
    expect([session.status, session.files.length, session.ran]).toEqual(['idle', 0, null]);
  });

  it('keeps the results that show while the next search runs, until its first ones come', async () => {
    const { core, session } = setup();
    core.texts.set('a.rs', 'needle\nhay');
    core.texts.set('b.rs', 'hay\nhay');
    session.query = 'needle';
    await session.run();
    await settle();
    session.collapsed.add('a.rs');
    session.scrollTop = 40;
    const ran = session.ran;
    core.hold = true;
    session.query = 'hay';
    void session.run();
    await settle();
    // The search before, as it was: its results, its folds, its options.
    expect([session.status, session.files.map((f) => f.path), session.ran, session.collapsed.size]).toEqual([
      'running',
      ['a.rs'],
      ran,
      1,
    ]);
    expect(session.upToDate).toBe(false);
    core.finish();
    await settle();
    expect([session.files.map((f) => f.path), session.ran?.options.pattern, session.collapsed.size]).toEqual([
      ['a.rs', 'b.rs'],
      'hay',
      0,
    ]);
    expect(session.scrollTop).toBe(0);
    // A search that finds nothing ends with nothing, the one before gone.
    session.query = 'none';
    void session.run();
    await settle();
    expect(session.files).toHaveLength(2);
    core.finish();
    await settle();
    expect([session.status, session.files.length, session.ran?.options.pattern]).toEqual(['done', 0, 'none']);
  });

  it('searches editors’ unsaved text, and names only without regex or filters', async () => {
    const { core, dirty, session } = setup();
    core.texts.set('a.rs', 'hay');
    core.texts.set('needle.rs', 'hay');
    dirty.set('a.rs', 'needle unsaved');
    session.query = 'needle';
    await session.run();
    await settle();
    expect(core.searches[0]?.overlays).toEqual([{ path: 'a.rs', text: 'needle unsaved' }]);
    expect(session.files[0]).toMatchObject({ path: 'a.rs', overlay: true, version: null });
    expect(session.names.map((n) => n.path)).toEqual(['needle.rs']);
    session.regex = true;
    await session.run();
    await settle();
    expect(session.names).toEqual([]);
    session.regex = false;
    session.include = 'src/**';
    expect(session.namesShow).toBe(false);
    expect(session.options()).toMatchObject({ include: ['src/**'], context: 0, maxLines: 20_000 });
    session.context = true;
    expect(session.options().context).toBe(2);
  });

  it('says why a search did not run, and stops one that runs', async () => {
    const { core, session } = setup();
    session.query = '(';
    session.regex = true;
    await session.run();
    expect(session.status).toBe('failed');
    expect(session.error).toEqual({ kind: 'pattern', reason: 'unclosed group' });
    core.texts.set('a.rs', 'x');
    core.hold = true;
    session.query = 'x';
    void session.run();
    await settle();
    session.stop();
    expect(session.status).toBe('stopped');
    expect(core.cancelled.length).toBe(1);
  });

  it('shows the filter row when a filter cannot be used, the row folded or not', async () => {
    const { session } = setup();
    session.query = 'x';
    session.include = 'src/[';
    session.showFilter = false;
    await session.run();
    expect(session.error).toEqual({ kind: 'include' });
    expect(session.showFilter).toBe(true);
  });

  it('shows the first batch at once and later ones at most every 100 ms', async () => {
    let on: ((e: SearchEvent_Serialize) => void) | null = null;
    const emit = (e: SearchEvent_Serialize) => on?.(e);
    const found = (path: string): FoundFile => ({
      path,
      version: { size: 1, mtimeMs: 0, tag: 't', sha256: 's' },
      lines: [{ line: 1, preview: 'x', previewStart: 0, cutBefore: false, matches: [{ start: 0, end: 1 }] }],
      context: [],
      overlay: false,
      guarded: false,
      lossy: false,
    });
    // The batches come by hand.
    const deps = setup();
    deps.core.api.searchRoot = async (_r, _o, _v, listen) => {
      on = listen;
      return { id: 1 };
    };
    deps.session.query = 'x';
    void deps.session.run();
    await settle();
    emit({ kind: 'files', files: [found('b.rs')] });
    expect(deps.session.files.map((f) => f.path)).toEqual(['b.rs']);
    emit({ kind: 'files', files: [found('a.rs')] });
    expect(deps.session.files).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(deps.session.files.map((f) => f.path)).toEqual(['a.rs', 'b.rs']);
    emit({ kind: 'files', files: [found('c.rs')] });
    emit({ kind: 'done', summary: summary({ limitHit: true }) });
    expect(deps.session.files).toHaveLength(3);
    expect(deps.session.summary?.limitHit).toBe(true);
    // The search goes into the history once its text stays.
    await vi.advanceTimersByTimeAsync(2000);
    expect(deps.remembered.map((e) => e.query)).toEqual(['x']);
  });

  it('searches changed files again by themselves, or says the list is out of date', async () => {
    const { core, session } = setup();
    core.texts.set('a.rs', 'needle');
    core.texts.set('b.rs', 'needle');
    session.query = 'needle';
    await session.run();
    await settle();
    session.toggle('b.rs');
    core.texts.set('a.rs', 'gone');
    core.texts.set('c.rs', 'needle too');
    session.changed({
      root: ROOT.id,
      changes: [
        { path: 'a.rs', kind: 'changed' },
        { path: 'c.rs', kind: 'created' },
      ],
      folders: [],
      rescan: false,
      git: false,
    });
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(core.searches.at(-1)?.options.only).toEqual(['a.rs', 'c.rs']);
    expect(session.files.map((f) => f.path)).toEqual(['b.rs', 'c.rs']);
    expect(session.collapsed.has('b.rs')).toBe(true);
    session.changed({ root: ROOT.id, changes: [], folders: [], rescan: true, git: false });
    expect(session.stale).toBe(true);
    const many = Array.from({ length: 65 }, (_, i) => ({ path: `f${i}`, kind: 'changed' as const }));
    session.stale = false;
    session.changed({ root: ROOT.id, changes: many, folders: [], rescan: false, git: false });
    expect(session.stale).toBe(true);
  });

  it('replaces in editors and files, keeps conflicts, and undoes both', async () => {
    const { core, editors, said, undone, session } = setup();
    core.texts.set('a.rs', 'old one\nold two');
    core.texts.set('b.rs', 'old');
    core.texts.set('c.rs', 'old');
    core.texts.set('open.rs', 'keep\nold');
    core.texts.set('.mcp.json', 'old');
    editors.set('open.rs', new FakeEditor('keep\nold'));
    session.query = 'old';
    session.replacement = 'new';
    await session.run();
    await settle();
    session.dismiss('a.rs', 2);
    // c.rs changes after the search.
    core.texts.set('c.rs', 'old, edited elsewhere');
    const plan = session.plan();
    expect(plan?.leftOut).toBe(1);
    expect(plan?.editors).toEqual([{ path: 'open.rs', version: core.version('open.rs'), lines: [2] }]);
    if (plan) await session.replace(plan);
    await settle();
    expect(core.texts.get('a.rs')).toBe('new one\nold two');
    expect(core.texts.get('b.rs')).toBe('new');
    expect(editors.get('open.rs')?.value).toBe('keep\nnew');
    expect(said[0]).toMatchObject({ replaced: 3, files: 3, conflicts: 1, failed: 0 });
    // Replaced lines left; the dismissed line and the changed file stay.
    expect(session.files.map((f) => [f.path, f.lines.map((l) => l.line)])).toEqual([
      ['.mcp.json', [1]],
      ['a.rs', [2]],
      ['c.rs', [1]],
    ]);
    await said[0]?.undo?.();
    expect(core.undone).toEqual([7]);
    expect(editors.get('open.rs')?.value).toBe('keep\nold');
    expect(undone).toEqual([]);
  });

  it('replaces one line at once, and an edited editor keeps its edit on undo', async () => {
    const { core, editors, said, undone, session } = setup();
    editors.set('e.rs', new FakeEditor('old\nold'));
    core.texts.set('e.rs', 'old\nold');
    session.query = 'old';
    session.replacement = 'x';
    await session.run();
    await settle();
    const one = session.plan({ path: 'e.rs', line: 2 });
    if (one) await session.replace(one);
    expect(editors.get('e.rs')?.value).toBe('old\nx');
    const typed = editors.get('e.rs');
    if (typed) typed.value = 'typed since';
    await said[0]?.undo?.();
    expect(editors.get('e.rs')?.value).toBe('typed since');
    expect(undone).toEqual([1]);
  });

  it('replaces in a clean editor only while it holds the version the search read', async () => {
    const { core, editors, said, session } = setup();
    core.texts.set('a.ts', 'foo\nbar');
    editors.set('a.ts', new FakeEditor('foo\nbar'));
    session.query = 'foo';
    session.replacement = 'x';
    await session.run();
    await settle();
    // An agent rewrites the file and the clean editor reloads: `foo` is on another line now.
    core.texts.set('a.ts', 'bar\nfoo');
    const reloaded = editors.get('a.ts');
    if (reloaded) reloaded.value = 'bar\nfoo';
    const plan = session.plan();
    if (plan) await session.replace(plan);
    await settle();
    expect(editors.get('a.ts')?.value).toBe('bar\nfoo');
    expect(said[0]).toMatchObject({ replaced: 0, files: 0, conflicts: 1, undo: null });
    // It was searched again, and shows where `foo` is now.
    expect(session.files.map((f) => [f.path, f.lines.map((l) => l.line)])).toEqual([['a.ts', [2]]]);
  });

  it('says that nothing was replaced when the core wrote nothing', async () => {
    const { core, said, session } = setup();
    core.texts.set('a.rs', 'old');
    session.query = 'old';
    session.replacement = 'new';
    await session.run();
    await settle();
    core.api.wsReplace = async () => ({
      status: 'error',
      error: { kind: 'invalidValue', code: null, message: '' },
    });
    const plan = session.plan();
    if (plan) await session.replace(plan);
    expect(said[0]).toMatchObject({ replaced: 0, files: 0, failed: 1, undo: null });
    expect(core.texts.get('a.rs')).toBe('old');
  });

  it('sends a replace of more files than one core call takes in parts, with one undo for all', async () => {
    const { core, said, session } = setup();
    core.texts.set('a.rs', 'old');
    session.query = 'old';
    session.replacement = 'new';
    await session.run();
    await settle();
    const parts: number[] = [];
    let undo = 0;
    core.api.wsReplace = async (_root, _options, _with, _preserve, files) => {
      parts.push(files.length);
      return {
        status: 'ok',
        data: {
          outcomes: files.map((f) => ({ path: f.path, replaced: 1, error: null, version: null })),
          undo: ++undo,
        },
      };
    };
    const version = core.version('a.rs');
    const disk = Array.from({ length: REPLACE_FILES + 3 }, (_, i) => ({
      path: `f${i}.rs`,
      version,
      lines: [1],
    }));
    await session.replace({ disk, editors: [], leftOut: 0, matches: disk.length });
    expect(parts).toEqual([REPLACE_FILES, 3]);
    expect(said[0]).toMatchObject({ replaced: REPLACE_FILES + 3, files: REPLACE_FILES + 3, failed: 0 });
    await said[0]?.undo?.();
    expect(core.undone).toEqual([2, 1]);
  });

  it('asks Replace all only with Replace on, results there and nothing running', async () => {
    const { core, session } = setup();
    core.texts.set('a.rs', 'old');
    session.query = 'old';
    await session.run();
    await settle();
    expect(session.canReplaceAll).toBe(false);
    session.showReplace = true;
    expect(session.canReplaceAll).toBe(true);
    session.dismiss('a.rs');
    expect(session.canReplaceAll).toBe(false);
    session.dismissed.clear();
    session.edited();
    expect(session.canReplaceAll).toBe(false);
  });

  it('does not ask Replace all when every result left shows the lock', async () => {
    const { core, session } = setup();
    core.texts.set('.mcp.json', '{ "old": 1 }');
    core.texts.set('a.rs', 'old');
    session.query = 'old';
    session.showReplace = true;
    await session.run();
    await settle();
    expect(session.canReplaceAll).toBe(true);
    session.dismiss('a.rs');
    // Only the guarded file is left: nothing of it is replaced here.
    expect(session.files.map((f) => f.path)).toContain('.mcp.json');
    expect(session.canReplaceAll).toBe(false);
  });

  it('is up to date after a search of the open files only', async () => {
    const { core, editors, session } = setup();
    core.texts.set('a.rs', 'needle');
    editors.set('a.rs', new FakeEditor('needle'));
    session.openOnly = true;
    session.query = 'needle';
    await session.run();
    await settle();
    expect(core.searches[0]?.options.only).toEqual(['a.rs']);
    expect(session.upToDate).toBe(true);
    session.openOnly = false;
    expect(session.upToDate).toBe(false);
  });

  it('shows 5 names first, 50 after Show more, and 5 again for a new text', async () => {
    const { core, session } = setup();
    for (let i = 0; i < 8; i++) {
      core.texts.set(`util${i}.rs`, 'x');
      core.texts.set(`config${i}.rs`, 'x');
    }
    session.query = 'util';
    await session.run();
    await settle();
    expect(session.names).toHaveLength(5);
    expect(session.namesMore).toBe(true);
    session.moreNames();
    await settle();
    expect(session.names).toHaveLength(8);
    session.query = 'config';
    await session.run();
    await settle();
    expect(session.names).toHaveLength(5);
  });

  it('folds, unfolds and dismisses', async () => {
    const { core, session } = setup();
    core.texts.set('a.rs', 'x\nx');
    session.query = 'x';
    await session.run();
    await settle();
    session.toggleAll();
    expect(session.allCollapsed).toBe(true);
    session.toggleAll();
    expect(session.collapsed.size).toBe(0);
    session.dismiss('a.rs', 1);
    expect(session.dismissed.has('a.rs')).toBe(false);
    session.dismiss('a.rs', 2);
    expect(session.dismissed.has('a.rs')).toBe(true);
  });
});
