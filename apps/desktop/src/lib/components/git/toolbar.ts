// The tools of the graph's head in the Git tab: in groups, the sync tools (Fetch, Pull, Push, or
// Publish), what makes (Branch, Stash, Pop) and the history (Undo, Redo), then Filters and Find at
// its end. What
// each is drawn with, what it waits for, what it runs, which say their names in how much room
// (`tiers`), and the keys of a toolbar: one Tab stop, the arrows from tool to tool.

import { flushSync } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Branch,
  Pop,
  Redo2,
  RotateCw,
  Stash,
  Undo2,
} from '$lib/components/ui/icons';
import { gitOps } from '$lib/git';
import type { OpClass, RunningOp } from '$lib/git/ops.svelte';
import type { RepoState } from '$lib/git/repo.svelte';
import type { Tool } from '$lib/git/tools';
import { gitUi } from '$lib/git/ui.svelte';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { capsOf, chordOf, type Chord } from '$lib/keys/chord';

export const ICONS = {
  undo: Undo2,
  redo: Redo2,
  fetch: RotateCw,
  pull: ArrowDownToLine,
  push: ArrowUpFromLine,
  publish: ArrowUpFromLine,
  branch: Branch,
  stash: Stash,
  pop: Pop,
} as const;

export const LABELS: Readonly<Record<Tool, MessageKey>> = {
  undo: 'git.tool.undo',
  redo: 'git.tool.redo',
  fetch: 'git.tool.fetch',
  pull: 'git.tool.pull',
  push: 'git.tool.push',
  publish: 'git.tool.publish',
  branch: 'git.tool.branch',
  stash: 'git.tool.stash',
  pop: 'git.tool.pop',
};

/** The groups of the graph's head, left to right; Find stands apart at its end. */
export const SYNC: readonly Tool[] = ['fetch', 'pull', 'push'];
/** Without a remote Publish stands for the sync tools. */
export const PUBLISH: readonly Tool[] = ['publish'];
export const MAKE: readonly Tool[] = ['branch', 'stash', 'pop'];
export const HISTORY: readonly Tool[] = ['undo', 'redo'];

/**
 * How short of room the head is, 0 to 6: the more, the fewer tools say their names. At 0 every one
 * does; at 1 Fetch, Undo, Redo, Filters and Find are icons; at 2 Pull, Push and Branch too, Stash
 * and Pop keep theirs (their icons say the least); at 3 every one is an icon but the one that is due; at 4
 * that one is its icon and its count. Past that the head folds tools into its menu (`folded`): at 5
 * Branch, Stash, Pop, Undo and Redo, at 6 the sync tools that are not due as well.
 */
export type Tier = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const LAST_TIER: Tier = 6;

/** Whether a tool says its name at `tier`; `due`: it is the sync action that is due. */
export function named(tool: Tool | 'filters' | 'find', tier: Tier, due: boolean): boolean {
  if (due) return tier < 4;
  switch (tool) {
    case 'fetch':
    case 'undo':
    case 'redo':
    case 'filters':
    case 'find':
      return tier === 0;
    case 'pull':
    case 'push':
    case 'publish':
    case 'branch':
      return tier <= 1;
    case 'stash':
    case 'pop':
      return tier <= 2;
  }
}

/** The tools the head holds in its menu at `tier`, in the head's order; `due`: the tool that is due. */
export function folded(tier: Tier, sync: readonly Tool[], due: Tool | null): readonly Tool[] {
  if (tier < 5) return [];
  return [...(tier < 6 ? [] : sync.filter((tool) => tool !== due)), ...MAKE, ...HISTORY];
}

/**
 * Px of air between two groups of the head, never a line: the same at every tier, so that the head
 * gives up words before it gives up the air that parts its groups.
 */
export const GROUP_GAP = 12;

/** The keys of a tool in a menu's words: "Ctrl Z". */
export const keysOf = (tool: Tool): string | undefined => capsOfTool(tool)?.join(' ');

/**
 * On the head: the first tier, from 0 up, at which what it holds fits its width, each at its natural
 * width (a name the head would cut counts whole), set through `set` and drawn at once before the
 * next is measured. The repository picker says its name through tier 2 where that leaves room; where
 * it does not, it is its icon alone (`bare`, as from tier 3 on) and the tiers are tried again, so
 * that the tools keep their names before the picker does. Again whenever the head's width changes or
 * a font comes; a change of what it holds (the tool that is due, its counts, the repository picker,
 * Find's count) makes the caller attach it anew.
 */
export const tiers =
  (set: (tier: Tier, bare: boolean) => void): Attachment<HTMLElement> =>
  (head) => {
    /** Px it would take as wide as what it holds wants: what passes its room does not fit. */
    const wants = () => {
      head.style.width = 'max-content';
      const width = head.offsetWidth;
      head.style.width = '';
      return width;
    };
    /** Draws `tier` and says whether it fits. */
    const fits = (tier: Tier, bare: boolean, room: number) => {
      set(tier, bare);
      flushSync();
      return wants() <= room;
    };
    const fit = () => {
      const room = head.clientWidth;
      for (const bare of [false, true])
        for (let tier: Tier = 0; tier <= (bare ? LAST_TIER : 2); tier = (tier + 1) as Tier)
          if (fits(tier, bare, room) || (bare && tier === LAST_TIER)) return;
    };
    const sizes = new ResizeObserver(fit);
    sizes.observe(head);
    // A font that comes late changes how wide the names are, not the head.
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    fonts?.addEventListener?.('loadingdone', fit);
    return () => {
      sizes.disconnect();
      fonts?.removeEventListener?.('loadingdone', fit);
    };
  };

/** What a running operation holds that the tool would need. */
export const HOLDS: Readonly<Record<Tool, OpClass>> = {
  undo: 'index',
  redo: 'index',
  fetch: 'net',
  pull: 'both',
  push: 'net',
  publish: 'net',
  branch: 'index',
  stash: 'index',
  pop: 'index',
};

/** The chords of the tools that have keys (the Git tab's own: Ctrl, or ⌘ on macOS). */
const CHORDS: Partial<Record<Tool, Chord>> = {
  undo: { ctrl: true, alt: false, shift: false, code: 'KeyZ' },
  redo: { ctrl: true, alt: false, shift: true, code: 'KeyZ' },
};

/** The caps of a tool's keys, as the system spells them: "Ctrl Z", on macOS "⌘ Z". */
export function capsOfTool(tool: Tool): string[] | undefined {
  const chord = CHORDS[tool];
  return chord ? capsOf(chord) : undefined;
}

/**
 * The Git tab's keys of the head's two lists, outside a text field: the branch's menu (Alt+B) and
 * the refs, Filters (Alt+F). Alt, ⌥ on macOS: ⌥⌘B is the right side's there.
 */
export const BRANCHES_CHORD: Chord = { ctrl: false, alt: true, shift: false, code: 'KeyB' };
export const FILTERS_CHORD: Chord = { ctrl: false, alt: true, shift: false, code: 'KeyF' };

/** Whether a key press is `chord`. */
export function pressed(event: KeyboardEvent, chord: Chord): boolean {
  const c = chordOf(event);
  return (
    c !== null &&
    c.ctrl === chord.ctrl &&
    c.alt === chord.alt &&
    c.shift === chord.shift &&
    c.code === chord.code
  );
}

/** The caps of the primary modifier (Ctrl, ⌘ on macOS) with a key (`KeyF`, `Enter`). */
export const primaryCaps = (code: string): string[] => capsOf({ ctrl: true, alt: false, shift: false, code });

/** The operation of the tool that runs now. */
export function runningOf(repo: RepoState | null, tool: Tool): RunningOp | null {
  if (!repo) return null;
  switch (tool) {
    case 'undo':
    case 'redo':
    case 'fetch':
    case 'pull':
      return repo.runs(tool);
    // Publish is a dialog first: Create and add runs from it.
    case 'publish':
      return repo.runs('remoteCreate');
    case 'push':
      return repo.runs('push', 'forcePush');
    case 'branch':
      return repo.runs('branchCreate');
    case 'stash':
      return repo.runs('stashPush');
    case 'pop':
      return repo.runs('stashPop');
  }
}

/** What a click on the tool does; Branch opens its popover at the tool. */
export function pressTool(repo: RepoState, tool: Tool, anchor: HTMLElement): void {
  if (tool === 'branch')
    gitUi.toggleNewBranch({ repo, start: null, from: repo.head?.label ?? '', anchor, align: 'center' });
  else if (tool === 'undo') void repo.undo();
  else if (tool === 'redo') void repo.redo();
  else if (tool === 'fetch') repo.fetch();
  else if (tool === 'pull') repo.pull();
  else if (tool === 'push') repo.push();
  else if (tool === 'publish') repo.publish();
  else if (tool === 'stash') repo.stash();
  else void repo.pop();
}

/** How a running operation is stopped, where it can be. */
export function cancelOf(run: RunningOp | null): (() => void) | undefined {
  if (!run || run.id === null || !run.cancellable || run.cancelled) return undefined;
  return () => void gitOps.cancel(run);
}

/**
 * On a `role="toolbar"`: one Tab stop among its buttons, the one the focus was on last (else the
 * first), and the arrows, Home and End from button to button. A button that comes later is no Tab
 * stop of its own.
 */
export const roving: Attachment<HTMLElement> = (bar) => {
  const buttons = () => [...bar.querySelectorAll<HTMLElement>('button')];
  const stop = () => {
    const all = buttons();
    const on =
      all.find((el) => el === document.activeElement) ?? all.find((el) => el.tabIndex === 0) ?? all[0];
    for (const el of all) el.tabIndex = el === on ? 0 : -1;
  };
  function onkeydown(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const all = buttons();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? all.length - 1
          : (at + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    all[to]?.focus();
  }
  function onfocusin(event: FocusEvent) {
    for (const el of buttons()) el.tabIndex = el === event.target ? 0 : -1;
  }
  stop();
  const changes = new MutationObserver(stop);
  changes.observe(bar, { childList: true, subtree: true });
  bar.addEventListener('keydown', onkeydown);
  bar.addEventListener('focusin', onfocusin);
  return () => {
    changes.disconnect();
    bar.removeEventListener('keydown', onkeydown);
    bar.removeEventListener('focusin', onfocusin);
  };
};
