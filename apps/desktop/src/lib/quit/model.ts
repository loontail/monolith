// The quit dialog's words (ADR 0027, docs/design/session-runtime.md "Exit"): why each chat would
// lose work, from what the core says (`quit-requested`) and what this run knows of the chat, and
// why a file is not saved. Pure functions.

import type { ScheduledJob } from '$lib/chat/events';
import type { ChatItem } from '$lib/chat/timeline.svelte';
import type { Value } from '$lib/ipc/client';
import type { Busy } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import type { AutosaveBlock } from '$lib/workspace/autosave';

/** Why a chat would lose work. */
export type QuitReason =
  | { kind: 'needsYou' }
  | { kind: 'works' }
  /**
   * What runs in the background: its first line, and how many more run. A command is an agent's own
   * words, as the CLI sent them: shown through VisibleText, so that hidden characters show.
   */
  | { kind: 'task'; title: string; more: number }
  | { kind: 'background' }
  | { kind: 'watcher' }
  /** When the next wakeup or cron fires (null: not known). */
  | { kind: 'schedule'; at: number | null };

/** What this run knows of a chat's background work. */
export interface QuitWork {
  tasks: readonly BackgroundTask[];
  schedule: readonly Pick<ScheduledJob, 'nextFireAt'>[];
  /** The calls in the chat, for a command's own words. */
  find(key: string): ChatItem | undefined;
}

/** The longest name of a task (its row cuts it earlier; a command can be of any length). */
const MAX_TASK = 200;

function line(text: string): string {
  const first = Array.from((text.trim().split(/\r?\n/u, 1)[0] ?? '').trim());
  return first.length > MAX_TASK ? `${first.slice(0, MAX_TASK - 1).join('')}…` : first.join('');
}

/** The command of a shell's call, as the user would recognise it. */
function command(task: BackgroundTask, find: QuitWork['find']): string {
  if (task.kind !== 'shell') return '';
  const item = task.toolUseId ? find(task.toolUseId) : undefined;
  const input: Value | undefined = item?.kind === 'tool' ? item.input : undefined;
  const text = input && typeof input === 'object' && !Array.isArray(input) ? input.command : null;
  return typeof text === 'string' ? line(text) : '';
}

/** The one reason a chat's row names: the strongest the core gave. */
export function quitReason(busy: readonly Busy[], work: QuitWork | null): QuitReason {
  if (busy.includes('card')) return { kind: 'needsYou' };
  if (busy.includes('turn')) return { kind: 'works' };
  if (busy.includes('background') || busy.includes('watcher')) {
    const running = (work?.tasks ?? [])
      .filter((task) => task.status === 'running' && task.background && !task.ambient)
      .sort((a, b) => a.startedAt - b.startedAt);
    for (const task of running) {
      const title = (work ? command(task, work.find) : '') || line(task.title);
      if (title) return { kind: 'task', title, more: running.length - 1 };
    }
    return { kind: busy.includes('background') ? 'background' : 'watcher' };
  }
  if (busy.includes('schedule')) {
    const times = (work?.schedule ?? []).flatMap((job) => (job.nextFireAt === null ? [] : [job.nextFireAt]));
    return { kind: 'schedule', at: times.length > 0 ? Math.min(...times) : null };
  }
  return { kind: 'works' };
}

/** Why a file's edits are not on disk. */
export type UnsavedState = 'unsaved' | 'deleted' | 'saving' | 'agent' | 'conflict' | 'readOnly' | 'failed';

/**
 * A file the quit lists is one whose edits no draft could keep either: what keeps them from the
 * disk, where the user can do something about it, else just that they are not saved.
 */
const SHOWN: Readonly<Partial<Record<AutosaveBlock, UnsavedState>>> = {
  saving: 'saving',
  agent: 'agent',
  conflict: 'conflict',
  readOnly: 'readOnly',
  failed: 'failed',
};

export function unsavedState(doc: {
  blocker(): AutosaveBlock | null;
  readonly conflict: null | 'changed' | 'deleted';
}): UnsavedState {
  const block = doc.blocker();
  // Two texts to choose from, or none on the disk any more.
  if (block === 'conflict' && doc.conflict === 'deleted') return 'deleted';
  return (block && SHOWN[block]) ?? 'unsaved';
}
