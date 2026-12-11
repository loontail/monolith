// Parts of the Git tab in a DOM: Esc in
// its fields leaves for a defined place, never for the page; a short commit column lets the commit
// block scroll with the files; a branch here and on a remote is one pill, which under the pointer
// shows the names at its commit whole, each a pill that acts on its name; a worktree's pill has no
// chats beside it; an author stands on the lane, as their picture from the connected host or
// their letters; a chosen row is a step off its ground, no colour of its own, and a node its column
// cuts out stands pinned at the edge; Solo is the Branch row of Find's Filters; the graph's island
// has its head of tools in its flow, which a file in the graph's place takes the room of, Find a popup
// over its rows that moves none of them; the toolbar's
// Find keeps its name while Find filters; the rows Find does not keep lose their colour; under Only
// matches the uncommitted changes stay and a run of hidden commits opens.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, gitDialogs } from '$lib/git';
import type { LocalRef, Tip } from '$lib/git/api';
import { WAIT_MS } from '$lib/git/find.svelte';
import { stashKey } from '$lib/git/refs';
import { scopeOf } from '$lib/git/solo';
import { identityPicture } from '$lib/identity';
import type { RepoState } from '$lib/git/repo.svelte';
import { soloOf } from '$lib/git/solo';
import { app, layout } from '$lib/stores';
import { chat } from '$lib/testing';
import { $, all, click, cleanup, press, settle, show } from '../ui/dom';
import RowOf from './GraphRow.svelte';
import GraphOf from './GraphView.svelte';
import RefsOf from './RefsList.svelte';
import PanelOf from './RefsPanel.svelte';
import PaneOf from './WorkingPane.svelte';
import UpstreamOf from './dialogs/UpstreamDialog.svelte';
import ToolbarOf from './GitToolbar.svelte';
import TabOf from './GitTab.svelte';
import StatusOf from './OpStatus.svelte';

type View = Component<Record<string, unknown>>;
const GraphRow = RowOf as unknown as View;
const GraphView = GraphOf as unknown as View;
const RefsList = RefsOf as unknown as View;
const RefsPanel = PanelOf as unknown as View;
const WorkingPane = PaneOf as unknown as View;
const UpstreamDialog = UpstreamOf as unknown as View;
const GitToolbar = ToolbarOf as unknown as View;
const GitTab = TabOf as unknown as View;
const OpStatusView = StatusOf as unknown as View;

// Where things stand and what they do, not how they move: what comes and goes does at once (lib/motion).
vi.mock('svelte/motion', async (original) => ({
  ...(await original<typeof import('svelte/motion')>()),
  prefersReducedMotion: { current: true },
}));

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
});
afterEach(cleanup);

describe('a branch checked out in another worktree', () => {
  it('is a worktree’s tip, says where it is, and git does not switch to it here', async () => {
    await repo.needRefs();
    const tip = repo.refs?.tips.find((t) => t.name === 'task/git-hunks');
    const local = repo.refs?.locals.find((b) => b.name === 'task/git-hunks');
    expect([tip?.kind, local?.worktree]).toEqual(['worktree', 'C:\\src\\atlas-worktrees\\git-hunks']);
    expect(repo.refs?.tips.find((t) => t.name === 'task/usage-ring')?.kind).toBe('local');
    const result = await repo.act({ op: 'switch', to: { kind: 'local', name: 'task/git-hunks' } });
    expect(result?.kind).toBe('failed');
    expect(repo.failure?.failure.code).toBe('checkedOutElsewhere');
    expect(repo.head?.branch).toBe('main');
  });

  it('has the chats of its worktree in its row of the refs, as the worktree has; main counts its commits', async () => {
    await repo.needRefs();
    const path = repo.refs?.worktrees.find((w) => w.branch === 'task/git-hunks')?.path ?? '';
    const before = app.sessions;
    onTestFinished(() => {
      app.sessions = before;
    });
    app.sessions = [chat('c1', ATLAS, { status: { state: 'working' } }, 0, { projectPath: path })];
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    const rings = (key: string) =>
      all('[data-ref-row]')
        .filter((r) => r.dataset.refRow === key)
        .flatMap((r) => [...r.querySelectorAll<HTMLElement>('[data-git-chat]')].map((c) => c.dataset.ring));
    expect([rings('local task/git-hunks'), rings(`worktree ${path}`)]).toEqual([['working'], ['working']]);
    // Without a chat there, the folder says where it is checked out.
    expect(all('[data-ref-row="local task/portability"] [data-git-chat]')).toHaveLength(0);
    expect($('[data-ref-row="local task/portability"] [role="img"]').getAttribute('aria-label')).toBe(
      'Worktree',
    );
    const main = repo.refs?.locals.find((b) => b.name === 'main');
    // The branch checked out says so after its name; the plate is for the ref chosen alone.
    const row = $('[data-ref-row="local main"]');
    expect(row.querySelector('[data-ref-checked-out]')?.getAttribute('aria-label')).toBe('Checked out');
    expect(row.className).not.toContain('row-chosen');
    const up = $('[data-ref-row="local main"] [role="img"]:not([data-ref-checked-out])');
    expect([up.textContent?.trim(), up.getAttribute('aria-label')]).toEqual([
      `↑${main?.ahead}`,
      `${main?.ahead} to push to ${main?.upstream}`,
    ]);
    // The arrow a little apart from the number.
    expect([[...up.children].map((c) => c.textContent), up.classList.contains('gap-0.5')]).toEqual([
      ['↑', String(main?.ahead)],
      true,
    ]);
  });

  it('goes to that worktree on a double click of its pill; another branch is checked out', async () => {
    const stop = repo.look('tab');
    onTestFinished(stop);
    await repo.refresh();
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    /** The pill of a name, its row in view. */
    const pill = async (full: string) => {
      const oid = repo.refs?.tips.find((t) => t.full === full)?.oid;
      if (oid) repo.show(oid);
      await settle();
      // The DOM here does not say when the graph scrolled there.
      $('[data-git-rows]').dispatchEvent(new Event('scroll'));
      await settle();
      // Under the pointer the row shows each of its names.
      const row = all('[data-git-rows] [data-git-row]').find((r) => r.dataset.gitRow === oid);
      row?.querySelector('[data-ref]')?.parentElement?.dispatchEvent(new PointerEvent('pointerenter'));
      await settle();
      const found = [
        ...all('[data-git-refs-all] [data-git-ref]'),
        ...all('[data-git-rows] [data-git-ref]'),
      ].find((p) => p.dataset.gitRef === full);
      if (!found) throw new Error(`no pill of ${full}`);
      return found;
    };
    const worktree = repo.refs?.worktrees.find((w) => w.branch === 'task/git-hunks');
    // What an earlier test left: no switch is asked for, so nothing fails anew.
    const before = repo.failure;
    (await pill('refs/heads/task/git-hunks')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect([repo.failure, repo.head?.branch]).toEqual([before, 'main']);
    expect(git.view(ATLAS, 'tab')?.id).toBe(worktree?.repo);
    (await pill('refs/heads/task/usage-ring')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await vi.waitFor(() =>
      expect([repo.head?.branch, repo.failure?.failure.code]).toEqual(['task/usage-ring', undefined]),
    );
  });
});

describe('a branch checked out in a worktree whose folder is gone', () => {
  it('is checked out here on a double click, the card says why git refuses, and Forget lets it', async () => {
    await installDevMocks('ref,git-worktree-gone');
    await git.ensure(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    const atlas = view ? git.repo(view.id) : undefined;
    if (!atlas) throw new Error('no atlas');
    const stop = atlas.look('tab');
    onTestFinished(stop);
    await atlas.refresh();
    await atlas.needRefs();
    atlas.failure = null;
    show(RefsList, { projectId: ATLAS, repo: atlas });
    show(OpStatusView, { projectId: ATLAS, repo: atlas, look: 'card' });
    await settle();
    const row = () => $('[data-ref-row="local task/portability"]');
    row().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await vi.waitFor(() => expect(atlas.failure?.failure.code).toBe('checkedOutElsewhere'));
    await settle();
    const card = $('[data-git-card] [data-git-strip]');
    expect(card.textContent).toContain('task/portability is checked out in the worktree portability');
    expect(card.textContent).toContain('whose folder is gone');
    const forget = all('[data-git-card] button').find((b) => b.textContent?.trim() === 'Forget the worktree');
    forget?.click();
    await vi.waitFor(() =>
      expect(atlas.refs?.worktrees.some((w) => w.branch === 'task/portability')).toBe(false),
    );
    await settle();
    row().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await vi.waitFor(() => expect(atlas.head?.branch).toBe('task/portability'));
  });
});

describe('a remote branch', () => {
  it('is checked out on a double click as its local branch, brought up to it, and the card says so', async () => {
    onTestFinished(repo.look('tab'));
    await repo.needRefs();
    const there = repo.refs?.remotes[0]?.branches.find((b) => b.name === 'main')?.oid;
    const older = repo.refs?.tags.find((t) => t.name === 'v0.4.0')?.oid ?? '';
    // main behind origin/main, with nothing of its own, and another branch checked out.
    await repo.act({ op: 'reset', commit: older, mode: 'soft' });
    await repo.act({ op: 'switch', to: { kind: 'local', name: 'task/usage-ring' } });
    await repo.refresh();
    await repo.needRefs();
    const main = repo.refs?.locals.find((b) => b.name === 'main');
    expect([main?.ahead, (main?.behind ?? 0) > 0]).toEqual([0, true]);
    show(RefsList, { projectId: ATLAS, repo });
    show(OpStatusView, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    $('[data-ref-row="remote origin/main"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await vi.waitFor(() => expect([repo.head?.branch, repo.head?.oid]).toEqual(['main', there]));
    await settle();
    expect($('[data-git-card] [data-git-strip]').textContent).toContain(
      'Switched to main and fast-forwarded it to origin/main',
    );
  });
});

describe('a branch that is not checked out', () => {
  /** Opens a ref row's menu; the names of its items. */
  async function menuOf(key: string): Promise<string[]> {
    const row = $(`[data-ref-row="${key}"]`);
    row.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await settle();
    return all('[role="menuitem"]').map((i) => i.textContent?.replace(/\s+/gu, ' ').trim() ?? '');
  }
  const item = (name: string) =>
    all('[role="menuitem"]').find((i) => i.textContent?.trim() === name) as HTMLElement;

  it('is pulled, pushed or published, and given an upstream or none, from its menu', async () => {
    onTestFinished(repo.look('tab'));
    await repo.needRefs();
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    // It follows origin and is at one with it: Pull, what it follows; nothing to push.
    const ring = await menuOf('local task/usage-ring');
    expect(ring).toEqual(expect.arrayContaining(['Pull', 'Set upstream…', 'Unset upstream']));
    expect(ring).not.toContain('Push');
    const act = vi.spyOn(repo, 'act');
    item('Pull').click();
    await settle();
    expect(act).toHaveBeenLastCalledWith({ op: 'branchPull', name: 'task/usage-ring' });
    await menuOf('local task/usage-ring');
    item('Set upstream…').click();
    expect(gitDialogs.shown).toMatchObject({
      kind: 'upstream',
      name: 'task/usage-ring',
      current: 'origin/task/usage-ring',
    });
    gitDialogs.close();
    // Checked out in another worktree and following nothing: published, never pulled under it.
    const portability = await menuOf('local task/portability');
    expect(portability).toEqual(expect.arrayContaining(['Publish to origin', 'Set upstream…']));
    expect(portability).not.toContain('Pull');
    expect(portability).not.toContain('Unset upstream');
    item('Publish to origin').click();
    await vi.waitFor(() =>
      expect(repo.refs?.locals.find((b) => b.name === 'task/portability')?.upstream).toBe(
        'origin/task/portability',
      ),
    );
    expect(act).toHaveBeenCalledWith({ op: 'branchPush', name: 'task/portability' });
    await menuOf('local task/usage-ring');
    item('Unset upstream').click();
    await vi.waitFor(() =>
      expect(repo.refs?.locals.find((b) => b.name === 'task/usage-ring')?.upstream).toBeNull(),
    );
    act.mockRestore();
  });

  it('follows the remote branch picked in a list that finds it by what is typed', async () => {
    onTestFinished(repo.look('tab'));
    await repo.needRefs();
    const closed = vi.fn();
    show(UpstreamDialog, {
      open: true,
      repo,
      name: 'task/usage-ring',
      current: 'origin/task/usage-ring',
      onclose: closed,
    });
    await settle();
    const rows = () => all('[data-pick-row]').map((r) => r.dataset.value);
    expect(rows()).toEqual(['origin/main', 'origin/task/usage-ring']);
    const field = $('[role="dialog"] input') as HTMLInputElement;
    field.value = 'main';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(rows()).toEqual(['origin/main']);
    $('[data-pick-row][data-value="origin/main"]').click();
    await vi.waitFor(() =>
      expect(repo.refs?.locals.find((b) => b.name === 'task/usage-ring')?.upstream).toBe('origin/main'),
    );
    expect(closed).toHaveBeenCalled();
  });
});

describe('Esc', () => {
  it('leaves the message for the row of the files Tab comes back to', async () => {
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    const rows = all('[data-file-row] button');
    expect(rows.length).toBeGreaterThan(1);
    $('[data-git-message]').focus();
    await press('Escape');
    expect(document.activeElement).toBe(rows[0]);
  });

  it('clears the refs’ filter, then leaves it to the popover, which closes; the arrow down shows the list’s ring', async () => {
    await repo.needRefs();
    show(RefsPanel, { projectId: ATLAS, repo, ondone: () => {} });
    await settle();
    const root = document.documentElement;
    root.removeAttribute('data-keys');
    const field = $('[data-git-refs-head] input') as HTMLInputElement;
    field.value = 'mai';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    const first = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field.dispatchEvent(first);
    await settle();
    expect([field.value, document.activeElement, first.defaultPrevented]).toEqual(['', field, true]);
    const second = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
    // The arrow down from the field into the list too.
    root.removeAttribute('data-keys');
    field.focus();
    await press('ArrowDown');
    expect([document.activeElement?.getAttribute('role'), root.hasAttribute('data-keys')]).toEqual([
      'listbox',
      true,
    ]);
    root.removeAttribute('data-keys');
  });
});

describe('several commits', () => {
  it('are selected by Ctrl+click, Shift+click and Shift+arrows, and Esc keeps the one the keys are at', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const rows = () => all('[data-git-rows] [data-git-row]');
    const row = (text: string) => {
      const found = rows().find((r) => r.textContent?.includes(text));
      if (!found) throw new Error(`no row ${text}`);
      return found;
    };
    const id = (text: string) => row(text).dataset.gitRow ?? '';
    const click = async (text: string, more: MouseEventInit = {}) => {
      row(text).dispatchEvent(new MouseEvent('click', { bubbles: true, ...more }));
      await settle();
    };
    const selected = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true');
    const [clamp, resize, hunk] = ['Clamp terminal', 'Add a resize test', 'Stage by hunk'];

    await click(clamp);
    await click(resize, { ctrlKey: true });
    expect(repo.selection).toMatchObject({ kind: 'commits', ids: [id(clamp), id(resize)], id: id(resize) });
    // The stash between them is no commit of several.
    expect(selected().map((r) => r.dataset.gitRow)).toEqual([id(clamp), id(resize)]);
    expect($('[data-git-rows]').getAttribute('aria-multiselectable')).toBe('true');

    // From the one Ctrl+click took in.
    await click(hunk, { shiftKey: true });
    expect(repo.selection).toMatchObject({
      kind: 'commits',
      ids: [id(resize), id(hunk)],
      anchor: id(resize),
    });
    $('[data-git-rows]').focus();
    await press('ArrowDown', { shiftKey: true });
    expect(repo.selection.kind === 'commits' && repo.selection.ids.length).toBe(3);
    await press('ArrowUp', { shiftKey: true });
    await press('ArrowUp', { shiftKey: true });
    expect(repo.selection).toEqual({ kind: 'commit', id: id(resize) });

    await click(clamp, { ctrlKey: true });
    expect(repo.back()).toBe(true);
    expect(repo.selection).toEqual({ kind: 'commit', id: id(clamp) });
    stop();
  });
});

describe('the commit block', () => {
  it('stays at the foot of the pane, tall or short, and scrolls with the lists only where not even their heads fit', async () => {
    const tall = await measured(800, 800);
    expect(tall.classList.contains('sticky')).toBe(true);
    await cleanup();
    // The lists give way: a short pane holds all it has.
    const short = await measured(250, 250);
    expect(short.classList.contains('sticky')).toBe(true);
    await cleanup();
    const cramped = await measured(250, 420);
    expect(cramped.classList.contains('static')).toBe(true);
  });
});

/** The commit block of a tab's pane `height` high, what it holds `whole` high. */
async function measured(height: number, whole: number): Promise<HTMLElement> {
  const stop = [paneSize('clientHeight', height), paneSize('scrollHeight', whole)];
  try {
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    return $('[data-git-pane="tab"] > [data-foot]');
  } finally {
    for (const back of stop) back();
  }
}

/** The pane's `name` is `value`, every other element's as it was; gives back what puts it back. */
function paneSize(name: 'clientHeight' | 'scrollHeight', value: number): () => void {
  const at = HTMLElement.prototype;
  const own = Object.getOwnPropertyDescriptor(at, name);
  const inherited = own ?? Object.getOwnPropertyDescriptor(Element.prototype, name);
  Object.defineProperty(at, name, {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches('[data-git-pane]') ? value : ((inherited?.get?.call(this) as number) ?? 0);
    },
  });
  return () => {
    if (own) Object.defineProperty(at, name, own);
    else Reflect.deleteProperty(at, name);
  };
}

describe('the graph', () => {
  /** The rows the graph shows of the atlas, as the core has them (with or without changes). */
  async function rows(flags: string): Promise<HTMLElement[]> {
    await installDevMocks(flags);
    await git.ensure(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    const shown = view ? git.repo(view.id) : undefined;
    if (!shown) throw new Error('no atlas');
    const stop = shown.look('tab');
    await shown.refresh();
    show(GraphView, { projectId: ATLAS, repo: shown, visible: true });
    await settle();
    await shown.graph.ensure(shown.graph.commits[3]?.id ?? '');
    await settle();
    stop();
    return all('[data-git-rows] [data-git-row]');
  }

  it('has the row of the changes only when there are some, and each stash before its commit', async () => {
    const dirty = await rows('ref');
    expect(dirty[0]?.dataset.gitRow).toBe('work');
    // The stash of the atlas was made on its second commit.
    const stash = dirty.findIndex((r) => r.hasAttribute('data-git-stash-row'));
    expect([stash, dirty[stash + 1]?.textContent]).toEqual([2, expect.stringContaining('Add a resize test')]);
    await cleanup();
    const clean = await rows('ref,git-clean');
    expect(clean[0]?.dataset.gitRow).toHaveLength(40);
    expect(all('[data-git-node="work"]')).toHaveLength(0);
  });

  it('draws an author by their picture from the connected host, one without one by the picture their address makes', async () => {
    await rows('ref');
    // The rows drawn ask for their authors a moment later.
    for (let i = 0; i < 20 && all('[data-git-face]').length === 0; i++) await settle();
    const marks = (email: string) =>
      all('[data-git-node="commit"]').filter((m) => m.getAttribute('aria-label')?.includes(email));
    const sam = marks('sam@home.example');
    const kim = marks('k.kim@work.example');
    expect([sam.length > 0, kim.length > 0]).toEqual([true, true]);
    // Each in a 2 px ring of its line's colour, the one a line into or out of
    // the node has; Sam (the user's profile) by his picture from the host, Kim by the picture her
    // address makes in her own colour.
    for (const mark of [...sam, ...kim]) {
      expect(mark.style.borderColor).toMatch(/^var\(--lane-\d\)$/);
      const lines = [...(mark.closest('[data-git-lanes-cell]')?.querySelectorAll('path') ?? [])];
      expect(lines.map((p) => p.style.stroke)).toContain(mark.style.borderColor);
    }
    for (const mark of sam) {
      expect(mark.querySelector('img[data-git-face]')?.getAttribute('src')).toMatch(/^data:image\//);
      expect(mark.querySelector('[data-identity-picture]')).toBeNull();
    }
    // Kim is none of the user's profiles: her picture is in the hue of her own address.
    const made = identityPicture('k.kim@work.example');
    for (const mark of kim) {
      expect(mark.querySelector('img')).toBeNull();
      const picture = mark.querySelector('[data-identity-picture]');
      expect(picture?.querySelector('rect')?.getAttribute('fill')).toBe(made.ground);
      expect(picture?.querySelector('path')?.getAttribute('fill')).toBe(made.ink);
      expect(picture?.querySelector('path')?.getAttribute('d')).toBe(made.path);
      expect(mark.textContent?.trim()).toBe('');
    }
  });

  /** The graph of a history of fourteen branches merged at once, wider than its column. */
  async function wide() {
    await installDevMocks('ref,git-lanes');
    await git.ensure(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    const shown = view ? git.repo(view.id) : undefined;
    if (!shown) throw new Error('no atlas');
    const stop = shown.look('tab');
    onTestFinished(stop);
    await shown.refresh();
    show(GraphView, { projectId: ATLAS, repo: shown, visible: true });
    await settle();
  }

  it('keeps the Graph column as wide as it came while its rows are scrolled', async () => {
    // A table 1000 px wide.
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-rows]') ? 1000 : (client?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    });
    await wide();
    const width = () => /--col-graph:\s*(\d+)px/u.exec($('[data-git-graph]').style.cssText)?.[1];
    const came = width();
    // The lanes of the merge of fourteen branches, as wide as the column may be: nine of them.
    expect(Number(came)).toBe(208);
    // Down to the rows of one lane: the message keeps its place.
    const box = $('[data-git-rows]');
    box.scrollTop = 100 * 32;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    expect(width()).toBe(came);
  });

  it('moves the lanes on a gesture that starts sideways, and leaves one that starts down to the rows', async () => {
    await wide();
    const lanes = all('[data-git-row] [data-git-lanes-cell]')[3];
    if (!lanes) throw new Error('no lanes');
    /** A wheel's event over the lanes at `at` ms; whether the rows were kept from scrolling. */
    const roll = (at: number, deltaX: number, deltaY: number, shiftKey = false) => {
      const event = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true });
      // The test's DOM takes neither from the event's init.
      Object.defineProperty(event, 'timeStamp', { value: at });
      Object.defineProperty(event, 'shiftKey', { value: shiftKey });
      lanes.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const x = () => $('[data-git-graph]').style.getPropertyValue('--graph-x');
    // A swipe down that drifts sideways, its glide too: the rows scroll, the lanes stay.
    expect([roll(0, 1, 12), roll(16, 8, 1), roll(32, 6, 0)]).toEqual([false, false, false]);
    await settle();
    expect(x()).toBe('0px');
    // After a rest, a swipe that starts sideways moves the lanes, and the rows stay, all of it.
    // Only what it goes sideways moves them: a turn down within it moves neither them nor the rows.
    expect([roll(500, 10, 2), roll(516, 1, 20), roll(532, 0, 24)]).toEqual([true, true, true]);
    await settle();
    expect(x()).toBe('-11px');
    expect($('[data-git-lanes-scroll]').scrollLeft).toBe(11);
    // A mouse's wheel with Shift moves them by its turn.
    expect(roll(1000, 0, 30, true)).toBe(true);
    await settle();
    expect(x()).toBe('-41px');
  });

  it('goes to a stash picked among the names, and not to one picked in it', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    onTestFinished(stop);
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    for (let i = 0; i < 20 && all('[data-git-stash-row]').length === 0; i++) await settle();
    const box = $('[data-git-rows]');
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    // Picked in the graph: it stays where it is.
    const row = $('[data-git-stash-row]');
    row.click();
    await settle();
    expect([repo.selection, box.scrollTop]).toEqual([{ kind: 'stash', oid: stash.oid }, 0]);
    repo.select({ kind: 'work' });
    await settle();
    // Picked in the refs: the graph goes to its row (this box has no height: it is the middle).
    repo.select({ kind: 'stash', oid: stash.oid }, stashKey(stash.oid));
    await settle();
    expect(box.scrollTop).toBeGreaterThan(0);
    expect($('[data-git-stash-row]').getAttribute('aria-selected')).toBe('true');
  });
});

describe('a pill of several names', () => {
  const tip = (name: string): Tip => ({
    oid: 'a'.repeat(40),
    kind: 'local',
    name,
    full: `refs/heads/${name}`,
  });
  const row = (tips: readonly Tip[]) => {
    show(GraphRow, {
      id: 'r',
      commit: {
        id: 'a'.repeat(40),
        parents: [],
        author: { name: 'Sam', email: 's@x.example' },
        at: 0,
        subject: 's',
      },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips,
      selected: false,
      onclick: () => {},
    });
    return $('[data-git-row] [data-tip]');
  };

  it("makes one of a branch here and its remote's at one commit, its tooltip says how it stands, and counts the others", async () => {
    const at = 'a'.repeat(40);
    const main: LocalRef = {
      name: 'main',
      oid: at,
      current: true,
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
      gone: false,
      worktree: null,
    };
    const tips: Tip[] = [
      { oid: at, kind: 'remote', name: 'origin/main', full: 'refs/remotes/origin/main' },
      { oid: at, kind: 'head', name: 'main', full: 'refs/heads/main' },
      { oid: at, kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
    ];
    const props = {
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips,
      remotes: ['origin'],
      locals: [main],
      selected: false,
      onclick: () => {},
    };
    show(GraphRow, props);
    const pills = all('[data-git-row] [data-ref]');
    expect(pills.map((p) => [p.dataset.ref, p.textContent?.trim()])).toEqual([['head', 'main']]);
    // A check before its name, a computer and a cloud after it: here and on origin, at one commit.
    expect($('[data-git-row] [data-ref] [role="img"]').getAttribute('aria-label')).toBe('Checked out');
    expect($('[data-git-row] [data-ref-places]').dataset.refPlaces).toBe('local remote');
    // At one with the cloud on it: the pill says all, so no tooltip repeats its name.
    expect(pills[0]?.hasAttribute('data-tip')).toBe(false);
    expect($('[data-ref-more]').textContent?.trim()).toBe('+1');
    // Its upstream elsewhere: no cloud, no counts on the pill; the tooltip says them, not its name.
    await cleanup();
    show(GraphRow, { ...props, tips: tips.slice(1), locals: [{ ...main, ahead: 2, behind: 3 }] });
    expect($('[data-git-row] [data-ref-places]').dataset.refPlaces).toBe('local');
    expect($('[data-git-row] [data-ref]').textContent?.trim()).toBe('main');
    expect($('[data-git-row] [data-ref]').dataset.tip).toBe('2 to push to origin/main, 3 to pull');
    await cleanup();
    show(GraphRow, props);
    // The author stands on the lane, named; there is no column of authors.
    const mark = $('[data-git-node="commit"]');
    expect([mark.getAttribute('aria-label'), mark.dataset.tip]).toEqual([
      'Sam, s@x.example',
      'Sam, s@x.example',
    ]);
    expect(all('[data-author-profile]')).toHaveLength(0);
  });

  it("draws a merge as a ring, and a remote's pill by its name and a cloud, which remote in the tooltip", async () => {
    const at = 'b'.repeat(40);
    const props = (remotes: string[]) => ({
      id: 'r',
      commit: {
        id: at,
        parents: ['1'.repeat(40), '2'.repeat(40)],
        author: { name: 'Sam', email: '' },
        at: 0,
        subject: 'm',
      },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips: [{ oid: at, kind: 'remote', name: 'origin/task/x', full: 'refs/remotes/origin/task/x' }],
      remotes,
      selected: false,
      onclick: () => {},
    });
    show(GraphRow, props(['origin', 'fork']));
    expect(all('[data-git-node]').map((n) => n.dataset.gitNode)).toEqual(['merge']);
    // A merge's message is muted, as a stash's.
    expect($('[data-git-subject]').className).toContain('text-muted');
    expect($('[data-git-row] [data-ref]').textContent?.trim()).toBe('task/x');
    expect($('[data-git-row] [data-ref-places]').dataset.refPlaces).toBe('remote');
    // Of two remotes, which one; of one, the cloud says it all.
    expect($('[data-git-row] [data-ref]').dataset.tip).toBe('origin/task/x');
    // Whole already, it has nothing more to show under the pointer.
    await point();
    expect(all('[data-git-refs-all]')).toHaveLength(0);
    await cleanup();
    show(GraphRow, props(['origin']));
    expect($('[data-git-row] [data-ref]').hasAttribute('data-tip')).toBe(false);
  });

  it("has a line of its commit's colour from the names to the node, under the lanes, one stroke all the way", async () => {
    const at = 'c'.repeat(40);
    const props = (tips: Tip[], more: Record<string, unknown> = {}) => ({
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 2, hue: 3, pieces: [{ kind: 'through', from: 0, to: 0, hue: 0 }] },
      lanes: 3,
      tips,
      selected: false,
      onclick: () => {},
      ...more,
    });
    const side: Tip = { oid: at, kind: 'local', name: 'side', full: 'refs/heads/side' };
    show(GraphRow, props([side]));
    const [names, lanes] = all('[data-git-ref-link]');
    expect(names?.closest('[data-git-refs-cell]')).not.toBeNull();
    // From the column's edge to the edge of the third lane's node (60 px, its mark 10 round), before
    // the lanes are drawn over it.
    expect([lanes?.style.left, lanes?.style.width]).toEqual(['0px', '50px']);
    expect(lanes?.nextElementSibling?.querySelector('[data-git-lanes]')).not.toBeNull();
    // Both parts one colour, one width, one height: no seam where the columns meet.
    const look = (el: HTMLElement | undefined) =>
      [el?.style.backgroundColor, el?.style.top, el?.style.height, el?.tagName].join(' ');
    expect(look(names)).toBe('var(--lane-3) 15px 1px SPAN');
    expect(look(lanes)).toBe(look(names));
    // Scrolled past the left edge, one part still: the lines fade out over it there.
    await cleanup();
    show(GraphRow, props([side], { shift: 10, graphWidth: 60, lanes: 6 }));
    const parts = all('[data-git-ref-link]');
    expect(parts).toHaveLength(2);
    expect(new Set(parts.map(look)).size).toBe(1);
    // Off what Find keeps, grey all the way; under forced colours the system's grey, as its node.
    await cleanup();
    show(GraphRow, props([side], { off: true }));
    expect(
      all('[data-git-ref-link]').map((l) => [l.style.backgroundColor, l.classList.contains('off')]),
    ).toEqual([
      ['var(--lane-off)', true],
      ['var(--lane-off)', true],
    ]);
    // A commit without names has none.
    await cleanup();
    show(GraphRow, props([]));
    expect(all('[data-git-ref-link]')).toHaveLength(0);
  });

  it("has its branches' pills filled with its line's colour, their places at a darker end; grey outlines off what Find keeps", async () => {
    const at = 'c'.repeat(40);
    const props = (more: Record<string, unknown> = {}) => ({
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 0, hue: 4, pieces: [] },
      lanes: 1,
      tips: [
        { oid: at, kind: 'local', name: 'side', full: 'refs/heads/side' },
        { oid: at, kind: 'remote', name: 'origin/fix', full: 'refs/remotes/origin/fix' },
        { oid: at, kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
      ],
      remotes: ['origin'],
      selected: false,
      onclick: () => {},
      ...more,
    });
    show(GraphRow, props());
    const pill = $('[data-git-row] [data-ref]');
    expect([pill.dataset.tone, pill.style.getPropertyValue('--pill-line')]).toEqual([
      'lane',
      'var(--lane-4)',
    ]);
    // Not its kind's colours; its computer at the darker end, as HEAD's.
    expect(pill.className).not.toMatch(/bg-ref-(?!tail)/u);
    expect($('[data-git-row] [data-ref] [data-ref-places]').className).toContain('bg-ref-tail');
    // Every name at the commit, a remote's and a tag too, is filled the same way.
    $('[data-git-row] [data-ref]').parentElement?.dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    const whole = all('[data-git-refs-all] [data-ref]');
    expect(whole.map((p) => [p.dataset.ref, p.dataset.tone])).toEqual([
      ['local', 'lane'],
      ['remote', 'lane'],
      ['tag', 'lane'],
    ]);
    expect($('[data-git-refs-all] [data-ref="remote"] [data-ref-places]').className).toContain('bg-ref-tail');
    await cleanup();
    show(GraphRow, props({ off: true }));
    const grey = $('[data-git-row] [data-ref]');
    expect([grey.dataset.tone, grey.style.getPropertyValue('--pill-line')]).toEqual(['off', '']);
    expect($('[data-git-row]').hasAttribute('data-git-off')).toBe(true);
    expect($('[data-git-subject]').className).toContain('text-disabled');
  });

  it('shows one cut name whole where it stands, in no panel, its tooltip only what the pill does not say', async () => {
    const at = 'a'.repeat(40);
    const cut = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('truncate') ? 300 : 0;
    });
    onTestFinished(() => cut.mockRestore());
    const name = 'CORE-768-patient-details-form-playwright';
    show(GraphRow, {
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips: [{ oid: at, kind: 'local', name, full: `refs/heads/${name}` }],
      remotes: ['origin'],
      locals: [
        {
          name,
          oid: at,
          current: false,
          upstream: `origin/${name}`,
          ahead: 0,
          behind: 2,
          gone: false,
          worktree: null,
        },
      ],
      selected: false,
      onclick: () => {},
    });
    await point();
    const alone = $('[data-git-refs-all]');
    expect(alone.className).not.toMatch(/surface-card|shadow-pop|border/u);
    const pills = [...alone.querySelectorAll<HTMLElement>('[data-ref]')];
    expect(pills.map((p) => [p.textContent?.trim(), p.dataset.tip])).toEqual([
      [name, `2 to pull from origin/${name}`],
    ]);
  });

  it('selects none of its words on a double click: the row, its pill and its count', () => {
    row([tip('main'), tip('side')]);
    for (const el of [$('[data-git-row]'), $('[data-git-row] [data-ref]'), $('[data-ref-more]')])
      expect(el.closest('.select-none'), el.outerHTML.slice(0, 60)).not.toBeNull();
  });

  it('nor does a row of the refs', async () => {
    await repo.needRefs();
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    expect($('[data-ref-row="local main"]').classList.contains('select-none')).toBe(true);
  });

  /** The pointer comes over the row's pill. */
  async function point() {
    $('[data-git-row] [data-ref]').parentElement?.dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
  }

  it('shows them all whole under the pointer, each pill as in the row, that acts on its name', async () => {
    const at = 'a'.repeat(40);
    const done: string[] = [];
    show(GraphRow, {
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips: [
        { oid: at, kind: 'head', name: 'main', full: 'refs/heads/main' },
        { oid: at, kind: 'remote', name: 'origin/main', full: 'refs/remotes/origin/main' },
        { oid: at, kind: 'remote', name: 'origin/fix', full: 'refs/remotes/origin/fix' },
        { oid: at, kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
      ],
      remotes: ['origin'],
      selected: false,
      onclick: () => done.push('row'),
      onpill: (t: Tip) => done.push(`pill ${t.full}`),
      onopen: (t: Tip) => done.push(`open ${t.full}`),
    });
    expect(all('[data-git-refs-all]')).toHaveLength(0);
    await point();
    const whole = all('[data-git-refs-all] [data-ref]');
    // main and origin/main at one commit are one row, as in the graph.
    expect(whole.map((p) => [p.dataset.ref, p.textContent?.trim(), p.dataset.gitRef])).toEqual([
      ['head', 'main', 'refs/heads/main'],
      ['remote', 'fix', 'refs/remotes/origin/fix'],
      ['tag', 'v1', 'refs/tags/v1'],
    ]);
    // The row's own pill and its count stay as they were: the list stands over them.
    expect([
      $('[data-git-row] [data-ref]').textContent?.trim(),
      $('[data-ref-more]').textContent?.trim(),
    ]).toEqual(['main', '+2']);
    whole[1]?.click();
    whole[1]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(done).toEqual(['row', 'pill refs/remotes/origin/fix', 'open refs/remotes/origin/fix']);
    $('[data-git-refs-all]').dispatchEvent(new PointerEvent('pointerleave'));
    await settle();
    expect(all('[data-git-refs-all]')).toHaveLength(0);
    // One name that is whole already has nothing more to show.
    await cleanup();
    row([tip('main')]);
    await point();
    expect(all('[data-git-refs-all]')).toHaveLength(0);
  });

  it('has no chats beside a worktree’s pill, in the row or whole under the pointer: names only', async () => {
    const at = 'a'.repeat(40);
    const before = app.sessions;
    onTestFinished(() => {
      app.sessions = before;
    });
    app.sessions = Array.from({ length: 6 }, (_, i) => chat(`c${i}`, ATLAS, { worktreeId: 'w1' }));
    const props = (refsWidth: number) => ({
      id: 'r',
      commit: { id: at, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: 's' },
      cells: { lane: 0, hue: 0, pieces: [] },
      lanes: 1,
      tips: [
        { oid: at, kind: 'worktree', name: 'worktree-agent-a1', full: 'refs/heads/worktree-agent-a1' },
        { oid: at, kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
      ],
      refsWidth,
      selected: false,
      onclick: () => {},
    });
    // Wide: the pill and the count of the other name.
    show(GraphRow, props(260));
    expect(all('[data-git-row] [data-ref-more]')).toHaveLength(1);
    expect(all('[data-git-row] :is([data-git-chats], [data-git-chat], [data-git-chats-more])')).toHaveLength(
      0,
    );
    // Narrow: the pill alone, the count gives way; under the pointer both names, no chat.
    await cleanup();
    show(GraphRow, props(90));
    expect(all('[data-git-row] [data-ref-more]')).toHaveLength(0);
    await point();
    expect(all('[data-git-refs-all] [data-ref]')).toHaveLength(2);
    expect(all('[data-git-refs-all] [data-git-chat]')).toHaveLength(0);
  });
});

describe('a row of the graph', () => {
  /** A commit of Sam's on lane `lane` (hue 3) of sixteen, in a Graph column 196 px wide. */
  const row = (id: string, lane: number, more: Record<string, unknown> = {}) =>
    show(GraphRow, {
      id,
      commit: { id, parents: [], author: { name: 'Sam', email: 's@x.example' }, at: 0, subject: id },
      cells: { lane, hue: 3, pieces: [] },
      lanes: 16,
      graphWidth: 196,
      selected: false,
      onclick: () => {},
      ...more,
    });
  const node = (id: string) => $(`[data-git-row="${id}"] [data-git-node]`);
  const bars = (id: string) => all(`[data-git-row="${id}"] [data-git-lanes-cell] .bar`);

  it('chosen, is the chosen band of a list and has no colour of its own; else the veil of a row', () => {
    row('chosen', 2, { selected: true });
    row('rest', 2);
    const chosen = $('[data-git-row="chosen"]');
    expect(chosen.getAttribute('aria-selected')).toBe('true');
    expect(chosen.classList.contains('band-chosen')).toBe(true);
    expect(chosen.classList.contains('row-hover')).toBe(false);
    expect(chosen.style.getPropertyValue('--row-lane')).toBe('');
    expect($('[data-git-row="rest"]').classList.contains('row-hover')).toBe(true);
  });

  it('stops the lines at its mark, and at the ring a chosen one has: inside it nothing is painted', () => {
    row('rest', 2, { lanes: 3 });
    row('chosen', 2, { lanes: 3, selected: true });
    const clip = (id: string) =>
      $(`[data-git-row="${id}"] [data-git-lanes-shown]`).style.getPropertyValue('clip-path');
    // On lane 2, 60 px in: its mark 10 round, its ring 2 px off it and 1.5 wide.
    expect(clip('rest')).toContain('M50 16a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z');
    expect(clip('chosen')).toContain('M46.5 16a13.5 13.5 0 1 0 27 0a13.5 13.5 0 1 0 -27 0Z');
    // The lanes fit their column: nothing to fade, no mask.
    expect($('[data-git-row="rest"] [data-git-lanes-shown]').style.getPropertyValue('mask-image')).toBe('');
    // The ring is an outline, so the gap inside it is clear.
    expect($('[data-git-row="chosen"] [data-git-node]').classList.contains('chosen')).toBe(true);
  });

  it('pins a node the column cuts out at the edge it is past, with its line, and has it on its lane once there', () => {
    // Not scrolled: lane 8 is under the right edge, lane 2 is on its lane.
    row('cut', 8);
    row('seen', 2);
    // Scrolled 120 px: lane 8 is on its lane, lane 0 is past the left edge.
    row('back', 8, { shift: 120 });
    row('left', 0, { shift: 120 });
    expect([node('cut').dataset.gitPinned, node('cut').style.left]).toEqual(['right', `${196 - 19 - 10}px`]);
    expect(bars('cut')).toHaveLength(1);
    expect([node('seen').dataset.gitPinned, node('seen').style.left]).toEqual([undefined, `${60 - 10}px`]);
    expect([node('back').dataset.gitPinned, node('back').style.left]).toEqual([
      undefined,
      `${192 - 120 - 10}px`,
    ]);
    expect(bars('back')).toHaveLength(0);
    expect([node('left').dataset.gitPinned, node('left').style.left]).toEqual(['left', `${19 - 10}px`]);
    // The lanes' lines fade out under both edges they go on past: a mask, no ground laid over them.
    const past = (id: string) => $(`[data-git-row="${id}"] [data-git-lanes-shown]`).dataset.gitPast;
    expect([past('left'), past('cut'), past('seen')]).toEqual(['left right', 'right', 'right']);
    expect($('[data-git-row="left"] [data-git-lanes-shown]').style.getPropertyValue('mask-image')).toContain(
      'linear-gradient(to right, transparent 26px, black 36px, black calc(100% - 36px), transparent calc(100% - 26px))',
    );
  });

  it('pins nothing where the lanes fit their column', () => {
    row('fits', 2, { lanes: 3 });
    expect(node('fits').dataset.gitPinned).toBeUndefined();
    expect($('[data-git-row="fits"] [data-git-lanes-shown]').dataset.gitPast).toBeUndefined();
    expect(all('[data-git-row="fits"] .bar')).toEqual([]);
  });

  it('runs the line from its names to its node where it stands, pinned or on its lane', () => {
    const tips = (id: string) => [{ oid: id, kind: 'local', name: id, full: `refs/heads/${id}` }];
    row('cut', 8, { tips: tips('cut') });
    row('back', 8, { shift: 120, tips: tips('back') });
    /** Its part in the Graph column, from where to where: under the lanes, to the node's edge. */
    const parts = (id: string) =>
      all(`[data-git-row="${id}"] [data-git-lanes-cell] [data-git-ref-link]`).map(
        (l) => `${l.style.left}+${l.style.width}`,
      );
    // To the edge of the node (its mark 10 round) where it stands: pinned 19 px from the column's
    // right edge, or on lane 8 (192 px) scrolled by 120, the lines fading out over it at the left.
    expect(parts('cut')).toEqual([`0px+${196 - 19 - 10}px`]);
    expect(parts('back')).toEqual([`0px+${192 - 120 - 10}px`]);
    // A node pinned in the edge's room: as far as the node.
    row('pinned', 0, { shift: 120, tips: tips('pinned') });
    expect(parts('pinned')).toEqual([`0px+${19 - 10}px`]);
  });

  it("stands a cut grey name, shown whole over the lanes, on the row's ground; a filled one on its own", async () => {
    const cut = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('truncate') ? 300 : 0;
    });
    onTestFinished(() => cut.mockRestore());
    const name = 'origin/CORE-768-patient-details-form-playwright';
    const whole = async (off: boolean) => {
      row('remote', 0, {
        tips: [{ oid: 'remote', kind: 'remote', name, full: `refs/remotes/${name}` }],
        remotes: ['origin'],
        selected: true,
        off,
      });
      $('[data-git-row] [data-ref]').parentElement?.dispatchEvent(new PointerEvent('pointerenter'));
      await settle();
      return $('[data-git-refs-all]');
    };
    const grey = await whole(true);
    expect(grey.dataset.kind).toBe('remote');
    expect(grey.classList.contains('grounded')).toBe(true);
    expect(grey.className).not.toMatch(/surface-/u);
    await cleanup();
    expect((await whole(false)).classList.contains('grounded')).toBe(false);
  });
});

describe('Solo of a branch', () => {
  it('greys what the branch does not reach, moves nothing, goes to its tip, steps through its commits, and ends', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    onTestFinished(stop);
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const rows = () => all('[data-git-rows] [data-git-row]');
    const order = rows().map((r) => r.dataset.gitRow);
    repo.focus = soloOf(null, 'local task/git-hunks', false);
    await settle();
    // Find shows it: its Filters are latched and say which, as their Branch row does.
    expect(repo.find.shown).toBe(true);
    const filters = $('[data-find-filters-button]');
    expect([filters.getAttribute('aria-pressed'), filters.getAttribute('aria-label')]).toEqual([
      'true',
      'Filters: task/git-hunks',
    ]);
    await click('[data-find-filters-button]');
    expect($('button[data-find-chip="branch"]').hasAttribute('data-find-set')).toBe(true);
    expect($('button[data-find-chip="branch"]').getAttribute('aria-label')).toBe('Branch: task/git-hunks');
    // Nothing moved; the branch's own commits look as ever, main's tip and the changes are grey.
    expect(rows().map((r) => r.dataset.gitRow)).toEqual(order);
    const kept = (text: string) =>
      !rows()
        .find((r) => r.textContent?.includes(text))
        ?.hasAttribute('data-git-off');
    expect([
      kept('Uncommitted changes'),
      kept('Clamp terminal'),
      kept('Stage by hunk'),
      kept('Commit box keeps'),
    ]).toEqual([false, false, true, true]);
    const id = (text: string) => rows().find((r) => r.textContent?.includes(text))?.dataset.gitRow;
    // The graph went to the branch's tip.
    expect(repo.selection).toEqual({ kind: 'commit', id: id('Stage by hunk') });
    // The arrows go to the branch's commits, one after the other.
    $('[data-find-next]').click();
    await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: id('Commit box keeps') });
    // Its row's × ends it.
    $('[data-find-chip-clear="branch"]').click();
    await settle();
    expect(repo.focus).toBeNull();
    expect(all('[data-find-chip="branch"][data-find-set]')).toHaveLength(0);
    expect(all('[data-git-off]')).toHaveLength(0);
  });
});

describe("the graph's island", () => {
  const tab = { id: 'git-atlas', kind: 'git', title: '', projectId: ATLAS };
  afterEach(() => {
    layout.contentWidth = 0;
  });
  async function opened(): Promise<RepoState> {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-rows]')).not.toBeNull());
    const shown = git.shown(ATLAS, 'tab');
    if (!shown) throw new Error('no atlas');
    return shown;
  }

  it('has its head of tools at its top, in its flow, the rows from its foot: nothing floats over them', async () => {
    await opened();
    const head = $('[data-git-toolbar]');
    expect($('[data-git-middle]').firstElementChild).toBe(head);
    expect(head.hasAttribute('data-float')).toBe(false);
    expect(head.className).not.toMatch(/\babsolute\b|rounded-pop|frost-plate|shadow-float|z-float/u);
    // Nothing kept free over the first row.
    const rows = $('[data-git-rows]');
    expect([rows.style.paddingTop, rows.style.scrollPaddingTop]).toEqual(['', '']);
    // Every tool is the head's, the sync ones first, Filters and Find last.
    expect(all('[data-git-toolbar] [data-git-tool]').map((b) => b.dataset.gitTool)).toEqual([
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'undo',
      'redo',
      'filters',
      'find',
    ]);
  });

  it('gives its whole height to a file opened in the graph’s place, the head of tools too, and has them back as it closes', async () => {
    const shown = await opened();
    shown.open({ kind: 'unstaged', path: 'crates/runtime/src/session.rs', from: null });
    await vi.waitFor(() => expect(document.querySelector('[data-git-toolbar]')).toBeNull());
    // The file's own head is the first of the island's.
    expect(all('[data-git-middle] [data-pane-head]')[0]?.dataset.measure).toBe('git-diff-head');
    expect(document.querySelector('[data-git-rows]')).toBeNull();
    shown.back();
    await vi.waitFor(() => expect(document.querySelector('[data-git-rows]')).not.toBeNull());
    expect($('[data-git-middle]').firstElementChild).toBe($('[data-git-toolbar]'));
  });

  it('opens Find in a popup of its own over the rows, the tools and the rows where they were', async () => {
    const shown = await opened();
    onTestFinished(() => shown.find.close());
    const tools = () => all('[data-git-toolbar] [data-git-tool]');
    const before = tools();
    const head = $('[data-git-toolbar]').nextElementSibling;
    shown.find.open();
    await settle();
    const plate = $('[role="search"][data-find-window]');
    // Over the rows, first in their box (Tab goes from the head to it, then to the rows), the
    // lifted plate 4 px under the heads' line and 6 px in from the right, round at its four
    // corners: nothing in the flow under the head. Not measured here, it has no room over the rows.
    expect(plate.parentElement).toBe($('[data-git-rows-box]'));
    expect(plate.nextElementSibling?.contains($('[data-git-rows]'))).toBe(true);
    expect(plate.className).toContain('absolute top-1 right-1.5');
    expect(plate.className).toMatch(/\brounded-pop\b.*\bfrost-lifted\b/u);
    expect($('[data-git-rows] > div > div:last-child').style.top).toBe('0px');
    expect($('[data-git-toolbar]').nextElementSibling).toBe(head);
    expect(tools()).toEqual(before);
    expect($('[data-git-tool="find"]').getAttribute('aria-pressed')).toBe('true');
    // Its field has the focus; Esc closes it and gives the focus back to the rows.
    await vi.waitFor(() => expect(document.activeElement?.hasAttribute('data-find-text')).toBe(true));
    plate.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(document.querySelector('[data-find-window]')).toBeNull();
    expect(shown.find.shown).toBe(false);
    expect(document.activeElement).toBe($('[data-git-rows]'));
  });

  it('gives the focus back on Esc to where it last came into Find from: the rows, though the tool opened it', async () => {
    const shown = await opened();
    onTestFinished(() => shown.find.close());
    const field = () => document.activeElement?.hasAttribute('data-find-text') === true;
    await click('[data-git-tool="find"]');
    await vi.waitFor(() => expect(field()).toBe(true));
    // A row clicked, the window stays; Ctrl+F from the rows goes to its field again.
    const rows = $('[data-git-rows]');
    await click(all('[data-git-rows] [data-git-row]')[2] ?? rows);
    rows.focus();
    await settle();
    expect(shown.find.shown).toBe(true);
    await press('f', { code: 'KeyF', ctrlKey: true });
    await vi.waitFor(() => expect(field()).toBe(true));
    await press('Escape');
    expect(document.querySelector('[data-find-window]')).toBeNull();
    expect(document.activeElement).toBe(rows);
  });
});

describe("the toolbar's Find", () => {
  it('keeps its name and its icon alone while Find filters, pressed, no count over it', async () => {
    await repo.needRefs();
    const find = repo.find;
    onTestFinished(() => find.close());
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const tool = () => $('[data-git-tool="find"]');
    const icon = () => tool().querySelector('svg')?.getAttribute('class');
    const before = icon();
    expect(tool().getAttribute('aria-label')).toBe('Find');
    find.byAuthor('Kim', 'k.kim@work.example');
    find.set({ when: { kind: 'today' } });
    await settle();
    expect(tool().getAttribute('aria-label')).toBe('Find');
    expect(icon()).toBe(before);
    expect(tool().getAttribute('aria-pressed')).toBe('true');
    expect([tool().textContent?.trim(), tool().querySelectorAll(':scope > :not(svg)').length]).toEqual([
      '',
      0,
    ]);
  });
});

describe('what Find does not keep', () => {
  it('keeps no stash while it has words: what they find in it is git’s subject of it, not its words', async () => {
    await repo.needRefs();
    onTestFinished(repo.look('tab'));
    const find = repo.find;
    // Closed as the tab closes it: the next search is read anew.
    onTestFinished(() => {
      find.close();
      find.follow([]);
    });
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    find.set({ text: 'resize' });
    find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
    for (let i = 0; i < 20 && find.matched === null; i++) await settle();
    await settle();
    const off = (text: string) =>
      all('[data-git-rows] [data-git-row]')
        .find((r) => r.textContent?.includes(text))
        ?.hasAttribute('data-git-off');
    // The commits above and below it are found; the stash between them, never counted, is grey.
    expect([off('Clamp terminal'), off('WIP on main'), off('Add a resize test')]).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('loses its colour, not its density: grey and solid, a line between kept commits whole, under Only matches too', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    onTestFinished(stop);
    const find = repo.find;
    onTestFinished(() => {
      find.hide = false;
      find.close();
    });
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    // Down to the fifth row: the rows to the twelfth are drawn.
    const box = $('[data-git-rows]');
    box.scrollTop = 4 * 32;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    const before = all('[data-git-rows] [data-git-row] [data-git-lanes] path').length;
    find.byAuthor('Kim', 'k.kim@work.example');
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
    for (let i = 0; i < 20 && find.matched === null; i++) await settle();
    await settle();
    const rows = () => all('[data-git-rows] [data-git-row]');
    expect(rows()).toHaveLength(12);
    const kept = () => rows().filter((r) => !r.hasAttribute('data-git-off'));
    const off = () => rows().filter((r) => r.hasAttribute('data-git-off'));
    // Kim's commits, and nothing else, are kept; every line is still drawn, none see-through.
    expect(kept().length).toBeGreaterThan(0);
    expect(kept().map((r) => r.dataset.gitRow)).toEqual(
      rows()
        .filter((r) => find.lit?.has(r.dataset.gitRow ?? ''))
        .map((r) => r.dataset.gitRow),
    );
    expect(off().length).toBeGreaterThan(0);
    const paths = all('[data-git-rows] [data-git-row] [data-git-lanes] path');
    expect(paths).toHaveLength(before);
    // The rows it does not keep: their nodes grey, their words the disabled ones, their lines grey
    // or turning grey (or back) along them; a kept one's node in its line's colour.
    for (const row of off()) {
      const node = row.querySelector<HTMLElement>('[data-git-node]');
      expect(node?.style.borderColor || node?.style.stroke, row.textContent ?? '').toBe('var(--lane-off)');
      const words = row.querySelector('[data-git-subject]') ?? row.querySelector('.font-semibold');
      expect(words?.className).toContain('text-disabled');
    }
    for (const row of kept()) {
      const node = row.querySelector<HTMLElement>('[data-git-node]');
      expect(node?.style.borderColor || node?.style.stroke).toMatch(/^var\(--lane-\d\)$/u);
    }
    const tones = paths.map((p) => p.dataset.gitTone ?? 'on');
    expect(tones).toContain('off');
    expect(tones.some((t) => t === 'fade' || t === 'rise')).toBe(true);
    // A turning line has its gradient, from its colour to the grey or back.
    const turning = paths.find((p) => p.dataset.gitTone === 'fade');
    const gradient = turning
      ? document.getElementById(/url\(#(.+)\)/u.exec(turning.style.stroke)?.[1] ?? '')
      : null;
    expect([...(gradient?.querySelectorAll('stop') ?? [])].map((s) => s.style.stopColor)).toEqual([
      expect.stringMatching(/^var\(--lane-\d\)$/u),
      'var(--lane-off)',
    ]);
    // Under Only matches every commit that stands is kept; a run shown again is not.
    find.hide = true;
    await settle();
    expect(
      rows()
        .slice(1)
        .every((r) => !r.hasAttribute('data-git-off')),
    ).toBe(true);
    all('[data-git-gap]')[0]?.click();
    await settle();
    expect(rows().some((r) => r.dataset.gitRow !== 'work' && r.hasAttribute('data-git-off'))).toBe(true);
  });
});

describe("Find's steps", () => {
  it('go to the first commit a new search keeps, then from one to the next', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    onTestFinished(stop);
    const find = repo.find;
    onTestFinished(() => find.close());
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    const tips = scopeOf(null, refs.tips, refs.locals, repo.graph.head);
    const kept = () => all('[data-git-rows] [data-git-row]:not([data-git-off])').map((r) => r.dataset.gitRow);
    // Closed, as the tab follows it.
    find.close();
    find.follow(tips);
    find.byAuthor('Kim', 'k.kim@work.example');
    find.follow(tips);
    for (let i = 0; i < 20 && find.matched === null; i++) await settle();
    await settle();
    const [first, second] = kept();
    expect(second).toBeDefined();
    expect(repo.selection).toEqual({ kind: 'commit', id: first });
    expect($('[data-find-count]').textContent?.trim()).toBe(`1 of ${find.count}`);
    // The arrows go on from it.
    expect($('[data-find-next]').hasAttribute('disabled')).toBe(false);
    $('[data-find-next]').click();
    await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: second });
    $('[data-find-previous]').click();
    await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: first });
    // The same search read again stays where the user went.
    $('[data-find-next]').click();
    await settle();
    find.follow([...tips, 'f'.repeat(40)]);
    await new Promise((done) => setTimeout(done, WAIT_MS + 20));
    expect(find.busy).toBe(true);
    for (let i = 0; i < 20 && find.busy; i++) await settle();
    await settle();
    expect([find.busy, repo.selection]).toEqual([false, { kind: 'commit', id: second }]);
  });
});

describe('where Find takes the graph', () => {
  /** The graph's rows `rows` high on screen, scrolled to `top`; its box. */
  async function graphOf(rows: number, top = 0): Promise<HTMLElement> {
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-rows]') ? rows * 32 : (client?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
    });
    await repo.needRefs();
    onTestFinished(repo.look('tab'));
    onTestFinished(() => repo.find.close());
    repo.select({ kind: 'work' });
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const box = $('[data-git-rows]');
    box.scrollTop = top;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    return box;
  }
  /** The id of the row whose message says `text`. */
  const idOf = (text: string) => repo.graph.commits.find((c) => c.subject.startsWith(text))?.id;
  /**
   * Find's window `high` px high: the whole rows it covers with its 4 px over it and the least 8
   * under it.
   */
  function windowOf(high: number): number {
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-find-window]') ? high : (offset?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offset);
    });
    return Math.ceil((4 + high + 8) / 32) * 32;
  }
  async function search(author: string, email: string) {
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    const n = repo.find.searched;
    repo.find.byAuthor(author, email);
    repo.find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
    for (let i = 0; i < 20 && (repo.find.busy || repo.find.searched === n); i++) await settle();
    await settle();
  }

  it('brings a branch put in Solo to its tip, clear of the edges, though rows it keeps were in view', async () => {
    // Four rows in view at the foot: commits the branch reaches.
    const box = await graphOf(4, 15 * 32);
    const tip = idOf('Portability audit');
    repo.focus = soloOf(null, 'local task/portability', false);
    for (let i = 0; i < 10 && repo.selection.kind !== 'commit'; i++) await settle();
    // Its tip is the tenth row: it comes to the middle.
    expect(repo.selection).toEqual({ kind: 'commit', id: tip });
    expect(box.scrollTop).toBe(9 * 32 - 2 * 32 + 16);
    // Another branch with it: to that one's tip.
    repo.focus = soloOf(repo.focus, 'local task/git-hunks', true);
    for (let i = 0; i < 10 && repo.selection.kind === 'commit' && repo.selection.id === tip; i++)
      await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: idOf('Stage by hunk') });
  });

  it('goes to the first row Find keeps where Only matches hides the tip of a branch put in Solo', async () => {
    const box = await graphOf(4);
    await search('Sam', 'sam@home.example');
    repo.find.hide = true;
    onTestFinished(() => void (repo.find.hide = false));
    await settle();
    // Below the rows that stand: none of them in view.
    box.scrollTop = 40 * 32;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    // The branch's tip is Kim's: hidden.
    repo.focus = soloOf(null, 'local task/portability', false);
    for (let i = 0; i < 10 && box.scrollTop === 40 * 32; i++) await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: idOf('One hash function') });
    box.dispatchEvent(new Event('scroll'));
    await settle();
    expect(box.scrollTop).toBeLessThan(40 * 32);
    expect($('[data-git-row][aria-selected="true"]').hasAttribute('data-git-off')).toBe(false);
    // Closed as the tab closes it: the next search is read anew.
    repo.find.close();
    repo.find.follow([]);
  });

  it('floats over the rows and changes nothing of the table as it comes and goes', async () => {
    windowOf(32);
    const box = await graphOf(10);
    const rowOf = (id: string | undefined) =>
      all('[data-git-rows] [data-git-row]').findIndex((r) => r.dataset.gitRow === id);
    const list = () => $('[data-git-rows] > div');
    const rows = () => $('[data-git-rows] > div > div:last-child');
    const height = list().style.height;
    // The fifth commit chosen, then the newest, under it: no room over the rows, no scroll, the list
    // as tall as before (the user: Find is a popup and does not change the table).
    for (const id of [repo.graph.commits[4]?.id, repo.graph.commits[0]?.id]) {
      repo.select({ kind: 'commit', id: id ?? '' });
      await settle();
      repo.find.open();
      await settle();
      expect([box.scrollTop, rows().style.top, list().style.height, rowOf(id) >= 0]).toEqual([
        0,
        '0px',
        height,
        true,
      ]);
      expect(box.hasAttribute('data-no-scroll-bar')).toBe(false);
      repo.find.close();
      await settle();
      expect([box.scrollTop, rows().style.top, list().style.height]).toEqual([0, '0px', height]);
    }
    // The wheel over the window scrolls the rows under it; with Ctrl it does not (the zoom).
    repo.find.open();
    await settle();
    const plate = $('[data-find-window]');
    const zoom = new WheelEvent('wheel', { deltaY: 40, bubbles: true });
    // happy-dom's wheel takes no keys.
    Object.defineProperty(zoom, 'ctrlKey', { value: true });
    plate.dispatchEvent(zoom);
    expect(box.scrollTop).toBe(0);
    plate.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
    expect(box.scrollTop).toBe(40);
  });

  it('brings a row it keeps to the first whole row under its window, but the first rows', async () => {
    const cover = windowOf(32);
    expect(cover).toBe(2 * 32);
    // Six rows on screen from the fourth: Kim's newest, the fifth row, stands under the window.
    const box = await graphOf(6, 3 * 32);
    repo.find.open(false);
    await settle();
    expect(box.scrollTop).toBe(3 * 32);
    await search('Kim', 'k.kim@work.example');
    expect(repo.selection).toEqual({ kind: 'commit', id: idOf('Stage by hunk') });
    // The list scrolls by whole rows: the fifth row is the first under the window's two.
    expect(box.scrollTop).toBe(2 * 32);
    // The next one Find keeps is in view under it: nothing moves.
    repo.find.step(1);
    await settle();
    expect([repo.selection, box.scrollTop]).toEqual([
      { kind: 'commit', id: idOf('Commit box keeps') },
      2 * 32,
    ]);
    // At the top, Sam's newest, the second row, stays under the window: the list has no room above
    // its first row to bring it down into.
    repo.find.close();
    await settle();
    box.scrollTop = 0;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    await search('Sam', 'sam@home.example');
    expect([repo.selection, box.scrollTop]).toEqual([{ kind: 'commit', id: idOf('Clamp terminal') }, 0]);
    // Where the rows stood off a whole row, a step settles them on the nearest one that keeps it.
    box.scrollTop = 32 + 10;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    repo.find.step(1);
    await settle();
    expect(box.scrollTop % 32).toBe(0);
    // Closed as the tab closes it: the next search is read anew.
    repo.find.close();
    repo.find.follow([]);
  });

  it('stays where it is when a row Find keeps is in view, and else goes to the first one', async () => {
    const box = await graphOf(4);
    // Sam's commit at the top is in view: the view stays, that commit is selected.
    await search('Sam', 'sam@home.example');
    expect([box.scrollTop, repo.selection]).toEqual([0, { kind: 'commit', id: idOf('Clamp terminal') }]);
    repo.find.close();
    await settle();
    // Down at the last rows, Sam's again: nothing moves; Kim's: up to her newest commit.
    box.scrollTop = 15 * 32;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    await search('Sam', 'sam@home.example');
    expect(box.scrollTop).toBe(15 * 32);
    repo.find.close();
    await settle();
    box.scrollTop = 16 * 32;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    await search('Kim', 'k.kim@work.example');
    for (let i = 0; i < 10 && repo.selection.kind !== 'commit'; i++) await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: idOf('Stage by hunk') });
    expect(box.scrollTop).toBeLessThan(16 * 32);
  });
});

describe('Only matches', () => {
  it('keeps the row of the uncommitted changes, and shows a run of hidden commits again, grey', async () => {
    await repo.needRefs();
    const stop = repo.look('tab');
    onTestFinished(stop);
    const find = repo.find;
    onTestFinished(() => {
      find.hide = false;
      find.close();
    });
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    find.hide = true;
    find.byAuthor('Kim', 'k.kim@work.example');
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
    for (let i = 0; i < 20 && find.matched === null; i++) await settle();
    await settle();
    const rows = () => all('[data-git-rows] [data-git-row]');
    expect(rows()[0]?.textContent).toContain('Uncommitted changes');
    expect(rows()[0]?.hasAttribute('data-git-off')).toBe(true);
    // Only Kim's commits stand, each run of the others one row.
    const off = () =>
      rows()
        .slice(1)
        .filter((r) => r.hasAttribute('data-git-off')).length;
    expect(off()).toBe(0);
    const run = all('[data-git-gap]')[0];
    const n = Number(run?.dataset.gitGap);
    expect(n).toBeGreaterThan(0);
    // A run and a commit are pressed as every row of a list is.
    expect([run?.classList.contains('row-press'), rows()[1]?.classList.contains('row-press')]).toEqual([
      true,
      true,
    ]);
    run?.click();
    await settle();
    expect(find.opened.size).toBeGreaterThanOrEqual(n);
    expect(off()).toBeGreaterThan(0);
  });
});

describe('where a branch picked or checked out takes the graph', () => {
  /** The graph's rows `rows` high on screen, scrolled to `top`; its box. */
  async function graphOf(rows: number, top = 0): Promise<HTMLElement> {
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-rows]') ? rows * 32 : (client?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
    });
    await repo.needRefs();
    onTestFinished(repo.look('tab'));
    repo.select({ kind: 'work' });
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await settle();
    const box = $('[data-git-rows]');
    box.scrollTop = top;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    return box;
  }
  /** The row of the uncommitted changes comes first, when there are some. */
  const lead = () => (all('[data-git-row="work"]').length > 0 ? 1 : 0);
  /** The commit of a row. */
  const commitAt = (row: number) => {
    const id = repo.graph.commits[row - lead()]?.id;
    if (!id) throw new Error(`no row ${row}`);
    return id;
  };

  it('moves nothing for one in view, and brings one out of view in the least way, 8 px in', async () => {
    // Rows 8 to 11 in view.
    const box = await graphOf(4, 8 * 32);
    repo.show(commitAt(10));
    await settle();
    expect(box.scrollTop).toBe(8 * 32);
    // Under the view: its foot 8 px over the view's.
    repo.show(commitAt(16));
    await settle();
    expect(box.scrollTop).toBe(16 * 32 + 32 - 4 * 32 + 8);
    // Over it: its top 8 px under the view's, not the list's top.
    repo.show(commitAt(3));
    await settle();
    expect(box.scrollTop).toBe(3 * 32 - 8);
  });

  it('brings a branch checked out here into view the least way: never to the top', async () => {
    const box = await graphOf(4);
    const refs = repo.refs;
    if (!refs) throw new Error('no refs');
    // A local branch whose tip is out of view, under it.
    const rowOfTip = (oid: string) => repo.graph.indexOf(oid) + lead();
    const branch = refs.tips.find((t) => t.kind === 'local' && rowOfTip(t.oid) >= 5);
    if (!branch) throw new Error('no branch out of view');
    const row = rowOfTip(branch.oid);
    repo.switchTo({ kind: 'local', name: branch.name });
    for (let i = 0; i < 20 && repo.refs?.tips.find((t) => t.kind === 'head')?.name !== branch.name; i++)
      await settle();
    for (let i = 0; i < 5; i++) await settle();
    expect(repo.refs?.tips.find((t) => t.kind === 'head')?.name).toBe(branch.name);
    expect(box.scrollTop).toBe(row * 32 + 32 - 4 * 32 + 8);
  });
});
