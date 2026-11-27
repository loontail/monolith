// docs/design/redesign/git.md 6.15: what changes a repository, a folder's trust or a worktree, and
// what reaches a remote, starts from the user's click or key. This reads the sources: those
// commands are called in the Git area only, and there never from an effect, a timer or a watch.

import { describe, expect, it } from 'vitest';
import { fakeGitApi, REPO_ID } from './fake';

const CLICK_ONLY = [
  'gitOp',
  'gitOpCancel',
  'gitInit',
  'gitClone',
  'gitTrustFolder',
  'gitUntrustFolder',
] as const;

/** The stores' ways to them (`git`, a repository's state, the operations). */
const STORE_WRITES = [
  'act',
  'run',
  'answer',
  'stage',
  'unstage',
  'stageAll',
  'unstageAll',
  'commit',
  'fetch',
  'pull',
  'push',
  'publish',
  'undo',
  'redo',
  'branch',
  'switchTo',
  'stash',
  'pop',
  'clone',
  'createRepository',
  'trust',
  'untrust',
  'newWorktree',
  'removeWorktree',
  'cherryPick',
];
/** A call on one of them, not on an array or the like that has a method of the same name. */
const ON_STORE = /\b(?:git|gitOps|repo|this\.repo)\.\w+$|^cherryPick$/u;

const sources = Object.entries(
  import.meta.glob<string>(['../**/*.{svelte,ts}', '../../routes/**/*.{svelte,ts}'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).filter(([file]) => !file.endsWith('.test.ts') && !file.includes('/dev/') && !file.endsWith('/bindings.ts'));

// The scan reads text: strings and comments are blanked, so that braces and names in them do not
// count.

/** `code` with the content of comments and strings replaced by spaces. */
function plain(code: string): string {
  const blank = (s: string) => s.replace(/[^\n]/gu, ' ');
  return code
    .replace(/\/\*[\s\S]*?\*\//gu, blank)
    .replace(/(^|[^:])\/\/[^\n]*/gu, (m, before: string) => before + blank(m.slice(before.length)))
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/gu, (m) => m[0] + blank(m.slice(1, -1)) + m[0]);
}

/** Where `code` calls a method or function of this name. */
function callsOf(code: string, name: string): number[] {
  const at: number[] = [];
  for (const m of plain(code).matchAll(new RegExp(`(?<![\\w$])${name}\\s*\\(`, 'gu'))) at.push(m.index);
  return at;
}

/** The end of the bracket that opens at `at`. */
function closing(code: string, at: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const open: string[] = [];
  for (let i = at; i < code.length; i++) {
    const c = code[i] as string;
    const close = pairs[c];
    if (close) open.push(close);
    else if (c === open.at(-1)) {
      open.pop();
      if (open.length === 0) return i;
    }
  }
  return code.length;
}

/** What runs without the user: an effect, a timer, the start of a component, a watch's message. */
const BY_ITSELF =
  /(?:\$effect(?:\.\w+)?|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|onMount)\s*(\()|\.onmessage\s*=[^=]/gu;

/** The calls of `names` in code that runs by itself, as they stand there. */
function strayCalls(code: string, names: readonly string[]): string[] {
  const text = plain(code);
  const spans: [number, number][] = [];
  for (const m of text.matchAll(BY_ITSELF)) {
    if (m[1]) {
      const open = m.index + m[0].length - 1;
      spans.push([open, closing(text, open)]);
      continue;
    }
    // The handler's body: a block, or the expression of an arrow.
    const arrow = text.indexOf('=>', m.index);
    const block = text.indexOf('{', m.index);
    if (arrow >= 0 && (block < 0 || arrow < block)) {
      const start = arrow + 2 + (/^\s*/u.exec(text.slice(arrow + 2))?.[0].length ?? 0);
      const end = text.slice(start).search(/[;\n]/u);
      spans.push(
        text[start] === '{' ? [start, closing(text, start)] : [start, end < 0 ? text.length : start + end],
      );
    } else if (block >= 0) spans.push([block, closing(text, block)]);
  }
  const out: string[] = [];
  for (const name of names)
    for (const at of callsOf(code, name))
      if (spans.some(([from, to]) => at > from && at < to)) {
        const start = text.lastIndexOf(' ', at) + 1;
        out.push(text.slice(start, at + name.length));
      }
  return out;
}

describe('what only a click starts', () => {
  it('is called in the Git area only', () => {
    const callers = sources
      .filter(([, code]) => CLICK_ONLY.some((name) => callsOf(code, name).length > 0))
      .map(([file]) => file);
    for (const file of callers) expect(file).toMatch(/^(\.\/|\.\.\/components\/git\/)/u);
    // One way for every write to a repository: the operations, with their needs and their progress.
    const ops = sources.filter(([, code]) => callsOf(code, 'gitOp').length > 0).map(([file]) => file);
    expect(ops).toEqual(['./ops.svelte.ts']);
  });

  it('never starts from an effect, a timer or a watch', () => {
    const area = sources.filter(([file]) => /^(\.\/|\.\.\/components\/git\/)/u.test(file));
    expect(area.length).toBeGreaterThan(15);
    for (const [file, code] of area) {
      expect(strayCalls(code, [...CLICK_ONLY]), file).toEqual([]);
      const writes = strayCalls(code, STORE_WRITES).filter((c) => ON_STORE.test(c));
      expect(writes, file).toEqual([]);
    }
  });

  it('a repository is made only on a click, wherever it is offered', () => {
    const offered = sources.filter(([, code]) => callsOf(code, 'createRepository').length > 0);
    expect(offered.length, 'the store and a file tab').toBeGreaterThan(1);
    for (const [file, code] of offered) expect(strayCalls(code, ['createRepository']), file).toEqual([]);
  });

  it('the scan finds what it looks for', () => {
    const names = ['gitOp'];
    for (const bad of [
      '$effect(() => { if (open) { void gitApi.gitOp(id, { op: "pull" }, null, ch); } });',
      '$effect.pre(() => gitApi.gitOp(id, op, null, ch));',
      'setTimeout(() => api.gitOp(id, op, null, ch), 10);',
      'setInterval(function () { api.gitOp(id, op, null, ch); }, 10);',
      'channel.onmessage = (event) => { if (event) void api.gitOp(id, op, null, ch); };',
      'channel.onmessage = (event) => api.gitOp(id, op, null, ch);',
      'channel.onmessage = function (event) { api.gitOp(id, op, null, ch); };',
      'onMount(() => { void api.gitOp(id, op, null, ch); });',
    ])
      expect(strayCalls(bad, names), bad).toHaveLength(1);
    for (const good of [
      'function pull() { return api.gitOp(id, op, null, ch); }\n$effect(() => { read(); });',
      'const onclick = () => void api.gitOp(id, op, null, ch); setTimeout(() => refresh(), 10);',
      '// $effect(() => api.gitOp(x))',
      'channel.onmessage = (event) => run.heard(event);\nasync function go() { await api.gitOp(id, op, null, ch); }',
    ])
      expect(strayCalls(good, names), good).toEqual([]);
    expect(callsOf('api.gitOpCancel(1); gitOps(2); x.gitOp (3)', 'gitOp')).toHaveLength(1);
  });

  it('the stand-in answers every command of the contract', async () => {
    const api = fakeGitApi();
    const list = await api.gitRepos('p', false);
    expect(list.status === 'ok' && list.data.repos[0]?.id).toBe(REPO_ID);
    const channel = { onmessage: () => {} } as never;
    const op = await api.gitOp(REPO_ID, { op: 'pull' }, null, channel);
    expect(op.status === 'ok' && op.data.kind === 'done' && op.data.detail.brief.head.label).toBe('main');
    const cloned = await api.gitClone('p', 'https://github.com/o/r.git', null, channel);
    expect(cloned.status === 'ok' && cloned.data.kind).toBe('done');
    for (const name of CLICK_ONLY) expect(typeof api[name], name).toBe('function');
  });
});
