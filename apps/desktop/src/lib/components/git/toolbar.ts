// The tools of the graph's head in the Git tab: in groups from its start the sync tools (Fetch, Pull,
// Push, or Publish), what makes (Branch, Stash, Pop) and the history (Undo, Redo), and Filters and
// Find at its end. What each is drawn with, what it waits for, what it runs, the head's shapes in the
// variant lab and which tools say their names in how much room in each (`LADDERS`, `tiers`), and the
// keys of a toolbar: one Tab stop, the arrows from tool to tool.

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

/** The groups of the graph's head, left to right from its start; Filters and Find stand at its end. */
export const SYNC: readonly Tool[] = ['fetch', 'pull', 'push'];
/** Without a remote Publish stands for the sync tools. */
export const PUBLISH: readonly Tool[] = ['publish'];
export const MAKE: readonly Tool[] = ['branch', 'stash', 'pop'];
export const HISTORY: readonly Tool[] = ['undo', 'redo'];

/**
 * How short of room the head is, 0 to 7: the more, the fewer tools say their names, and past a
 * shape's own tier the head folds tools into its menu (⋯). Each shape of the head (`Shape`) gives up
 * its words in an order of its own (`LADDERS`).
 */
export type Tier = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * The head's shapes, in the variant lab (`gittoolbar`); 'a' ships.
 * - a: plates. Each group one plate of its own (the sync tools, what makes, the history) and, at the
 *   head's end, Filters and Find one field; the due one's count lit in ink.
 * - b: one main action. The sync action that matters now as the one button with words, filled, its
 *   menu holding the other two; the rest icons; Filters an icon, Find a field at the end.
 * - c: tiles. Each tool its icon over its name, the tools in the middle of the head, Filters and Find
 *   tiles at its end.
 * - d: a command bar. The tools icons from the head's start, the due one with its name, and a wide
 *   field to its end that is Find, Filters docked inside its end.
 */
export type Shape = 'a' | 'b' | 'c' | 'd';
export const shapeOf = (variant: string): Shape =>
  variant === 'b' || variant === 'c' || variant === 'd' ? variant : 'a';

/** How Find stands: with its name and keys, with its name, or its icon alone. */
export type FindForm = 'long' | 'short' | 'icon';

/** The order in which a shape gives up its words and its room. */
export interface Ladder {
  /** Its shortest tier. */
  readonly last: Tier;
  /** Whether a tool says its name at `tier`; `due`: it is the sync action that is due. */
  named(tool: Tool | 'filters', tier: Tier, due: boolean): boolean;
  /** The tools in its menu at `tier`, in the head's order; `due`: the tool that is due. */
  folded(tier: Tier, sync: readonly Tool[], due: Tool | null): readonly Tool[];
  /** Filters is an item of its menu. */
  filtersFolded(tier: Tier): boolean;
  find(tier: Tier): FindForm;
}

const syncOthers = (sync: readonly Tool[], due: Tool | null) => sync.filter((tool) => tool !== due);

/**
 * a: at 0 every one says its name, Undo and Redo icons always; at 1 Find's field gives up its keys;
 * at 2 Fetch, Pull and Push are icons but the due one, Filters too; at 3 Branch; at 4 Stash and Pop;
 * at 5 the due one is its icon and its count, Find its icon. Past that its menu holds what makes and
 * the history (6), then the sync tools that are not due and Filters (7).
 */
const PLATES: Ladder = {
  last: 7,
  named(tool, tier, due) {
    if (due) return tier < 5;
    switch (tool) {
      case 'undo':
      case 'redo':
        return false;
      case 'fetch':
      case 'pull':
      case 'push':
      case 'publish':
      case 'filters':
        return tier < 2;
      case 'branch':
        return tier < 3;
      case 'stash':
      case 'pop':
        return tier < 4;
    }
  },
  folded: (tier, sync, due) =>
    tier < 6 ? [] : [...(tier < 7 ? [] : syncOthers(sync, due)), ...MAKE, ...HISTORY],
  filtersFolded: (tier) => tier === 7,
  find: (tier) => (tier === 0 ? 'long' : tier < 5 ? 'short' : 'icon'),
};

/**
 * b: the main action says its name and count, the rest are icons always; at 1 Find's field gives up
 * its keys, at 2 the main action is its icon and count, at 3 Find is its icon; then its menu holds
 * what makes and the history (4), and Filters (5).
 */
const MAIN: Ladder = {
  last: 5,
  named: (tool, tier, due) => (due || tool === 'fetch' ? tier < 2 : false),
  folded: (tier) => (tier < 4 ? [] : [...MAKE, ...HISTORY]),
  filtersFolded: (tier) => tier === 5,
  find: (tier) => (tier === 0 ? 'long' : tier < 3 ? 'short' : 'icon'),
};

/**
 * c: every tile says its name under its icon, the tiles in the head's middle; at 1 they stand from
 * its start; at 2 every one is its icon (the due one keeps its count); then its menu holds what
 * makes and the history (3), the sync tools that are not due (4), and Filters (5).
 */
const TILES: Ladder = {
  last: 5,
  named: (_tool, tier) => tier < 2,
  folded: (tier, sync, due) =>
    tier < 3 ? [] : [...(tier < 4 ? [] : syncOthers(sync, due)), ...MAKE, ...HISTORY],
  filtersFolded: (tier) => tier === 5,
  find: (tier) => (tier < 2 ? 'short' : 'icon'),
};

/**
 * d: the tools are icons, the due one its name and count, Filters its name in the field; at 1 the due
 * one is its icon and count, at 2 the field gives up its keys and Filters its name; then its menu
 * holds what makes and the history (3), and the sync tools that are not due (4); at 5 the field is
 * its icon and Filters'. Filters stays in the field.
 */
const COMMAND: Ladder = {
  last: 5,
  named: (tool, tier, due) => (due ? tier === 0 : tool === 'filters' && tier < 2),
  folded: (tier, sync, due) =>
    tier < 3 ? [] : [...(tier < 4 ? [] : syncOthers(sync, due)), ...MAKE, ...HISTORY],
  filtersFolded: () => false,
  find: (tier) => (tier < 2 ? 'long' : tier < 5 ? 'short' : 'icon'),
};

export const LADDERS: Readonly<Record<Shape, Ladder>> = { a: PLATES, b: MAIN, c: TILES, d: COMMAND };
export const LAST_TIER: Tier = PLATES.last;

/** Whether a tool of the shipped head says its name at `tier`. */
export const named = (tool: Tool | 'filters', tier: Tier, due: boolean): boolean =>
  PLATES.named(tool, tier, due);

/** The tools the shipped head holds in its menu at `tier`. */
export const folded = (tier: Tier, sync: readonly Tool[], due: Tool | null): readonly Tool[] =>
  PLATES.folded(tier, sync, due);

/**
 * Px of air between two groups of the head where air alone parts them (b, d; a's plates stand 8
 * apart, c's tiles have a hairline between groups): the same at every tier, so that the head gives
 * up words before it gives up the air that parts its groups.
 */
export const GROUP_GAP = 12;

/** The keys of a tool in a menu's words: "Ctrl Z". */
export const keysOf = (tool: Tool): string | undefined => capsOfTool(tool)?.join(' ');

/**
 * On the head: the first tier, from 0 up, at which what it holds fits its width, each at its natural
 * width (a name the head would cut counts whole), set through `set` and drawn at once before the
 * next is measured. Again whenever the head's width changes or a font comes; a change of what it
 * holds (the tool that is due, its counts, Find's count) makes the caller attach it anew.
 */
export const tiers =
  (set: (tier: Tier) => void, last: Tier = LAST_TIER): Attachment<HTMLElement> =>
  (head) => {
    /** Px it would take as wide as what it holds wants: what passes its room does not fit. */
    const wants = () => {
      head.style.width = 'max-content';
      const width = head.offsetWidth;
      head.style.width = '';
      return width;
    };
    /** Draws `tier` and says whether it fits. */
    const fits = (tier: Tier, room: number) => {
      set(tier);
      flushSync();
      return wants() <= room;
    };
    const fit = () => {
      const room = head.clientWidth;
      for (let tier: Tier = 0; tier <= last; tier = (tier + 1) as Tier)
        if (fits(tier, room) || tier === last) return;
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
 * The Git tab's keys of its two lists, outside a text field: the branch menu (Alt+B, at the head's
 * Branch tool) and the refs, Filters (Alt+F). Alt, ⌥ on macOS: ⌥⌘B is the right side's there.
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
