// The tools of the Git tab's two heads: the history tools over the graph (Undo, Redo, Branch, Stash,
// Pop, Find) and the sync tools over the commit pane (Fetch, Pull, Push, or Publish). What each is
// drawn with, what it waits for, what it runs, and the keys of a toolbar: one Tab stop, the arrows
// from tool to tool.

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

export const KEYS: Partial<Record<Tool, readonly string[]>> = {
  undo: ['Ctrl', 'Z'],
  redo: ['Ctrl', 'Shift', 'Z'],
};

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
