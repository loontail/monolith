// The tools of the graph's head in the Git tab: in groups from its start the sync tools (Fetch, Pull,
// Push, or Publish), what makes (Branch, Stash, Pop) and the history (Undo, Redo), and Filters and
// Find at its end. What each is drawn with, what it waits for, what it runs, and the keys of a
// toolbar: one Tab stop, the arrows from tool to tool.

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
} from '@monolith/design-system/icons';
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
 * Px of the head's parts: a tool, the air between two of a group, a hairline between two groups with
 * its air (`.rule`), the least air before Filters and Find at its end, which are two tools.
 */
const TOOL = 32;
const GAP = 2;
const RULE = 17;
const END_AIR = 12;
const span = (tools: number) => tools * TOOL + (tools - 1) * GAP;

/**
 * Px the head's tools take with its last `folds` groups in its ⋯, Filters and Find included. With
 * every group in it the ⋯ stands first, after the repository's hairline: no hairline of its own.
 */
export function toolsWidth(groups: readonly number[], folds: number): number {
  const shown = groups.slice(0, groups.length - folds);
  if (shown.length === 0) return TOOL + END_AIR + span(2);
  return (
    shown.reduce((sum, tools) => sum + span(tools), 0) +
    (shown.length - 1) * RULE +
    (folds > 0 ? RULE + TOOL : 0) +
    END_AIR +
    span(2)
  );
}

/** Px the repository at the head's start takes, its hairline included: its whole name, and its least. */
export interface Lead {
  readonly whole: number;
  readonly least: number;
}

/**
 * The repository at the head's start as `foldsFor` counts it, from its button's px with its whole
 * name: at its least its sign and chevron (16, 12), its sides (8 each) and two gaps of 6; its
 * hairline after it either way.
 */
export const leadOf = (whole: number): Lead => ({
  whole: whole + RULE,
  least: 16 + 12 + 2 * 8 + 2 * 6 + RULE,
});

/**
 * How many of the head's last groups of tools (`groups`, how many each holds, left to right) go into
 * its ⋯ for all it holds to fit `room` px: none while every tool fits; else the history, then what
 * makes, in a group of their own after a hairline; the sync tools stand. With the repository at the
 * head's start (`lead`) they fold in the room its whole name leaves; past the last of those folds
 * its name gives way, down to its sign and chevron, and only where even that is short do the sync
 * tools go into the ⋯ too. None while the head has no width yet.
 */
export function foldsFor(groups: readonly number[], room: number, lead?: Lead): number {
  if (!(room > 0)) return 0;
  const most = Math.max(0, groups.length - 1);
  for (let folds = 0; folds < most; folds++) {
    if (toolsWidth(groups, folds) + (lead?.whole ?? 0) <= room) return folds;
  }
  if (!lead || toolsWidth(groups, most) + lead.least <= room) return most;
  return groups.length;
}

/** The keys of a tool in a menu's words: "Ctrl Z". */
export const keysOf = (tool: Tool): string | undefined => capsOfTool(tool)?.join(' ');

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
    gitUi.toggleNewBranch({ repo, start: null, from: repo.head?.label ?? '', anchor, align: 'start' });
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
