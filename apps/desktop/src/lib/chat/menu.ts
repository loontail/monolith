// The chat menu (docs/design/redesign/chat.md 2.3) and what its actions would stop (2.14, 2.15).
// Pure: the header's ChatMenu draws the entries, chatActions runs them. A chat has five items, an
// archived one four; an item that cannot run now stays and says why.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { isAgentWork } from './events';

export type ChatMenuId = 'rename' | 'branch' | 'terminal' | 'export' | 'archive' | 'unarchive' | 'delete';

export interface ChatMenuEntry {
  id: ChatMenuId;
  label: MessageKey;
  /** Why it cannot run now; null: it can. */
  why: MessageKey | null;
  /** A line stands above it. */
  divider: boolean;
  danger: boolean;
}

/** What the menu needs of a chat. */
export interface ChatMenuFacts {
  archived: boolean;
  /** Monolith's core answers. */
  available: boolean;
  /** The chat has a conversation: a message was sent. */
  started: boolean;
  /** A turn runs or waits for the user. */
  working: boolean;
  /** The provider resumes a conversation in its own program (`terminalResume`). */
  terminalResume: boolean;
}

const LABELS: Readonly<Record<ChatMenuId, MessageKey>> = {
  rename: 'lifecycle.rename',
  branch: 'lifecycle.branch',
  terminal: 'lifecycle.terminal',
  export: 'lifecycle.export',
  archive: 'lifecycle.archive',
  unarchive: 'lifecycle.unarchive',
  delete: 'lifecycle.delete',
};

const entry = (id: ChatMenuId, why: MessageKey | null, divider = false): ChatMenuEntry => ({
  id,
  label: LABELS[id],
  why,
  divider,
  danger: id === 'delete',
});

export function chatMenu(f: ChatMenuFacts): ChatMenuEntry[] {
  const offline: MessageKey | null = f.available ? null : 'lifecycle.why.offline';
  const notStarted: MessageKey | null = f.started ? null : 'lifecycle.why.notStarted';
  const empty: MessageKey | null = f.started ? null : 'lifecycle.why.empty';
  if (f.archived)
    return [
      entry('rename', offline),
      entry('export', offline ?? empty),
      entry('unarchive', offline),
      entry('delete', offline, true),
    ];
  const out = [
    entry('rename', offline),
    entry('branch', offline ?? notStarted ?? (f.working ? 'lifecycle.why.working' : null)),
  ];
  if (f.terminalResume) out.push(entry('terminal', offline ?? notStarted));
  out.push(entry('export', offline ?? empty), entry('archive', offline));
  return out;
}

/** Something that runs in a chat and would stop. */
export interface ChatWork {
  key: string;
  kind: 'turn' | 'agent' | 'command' | 'terminal';
  /** An agent's or a command's own title, when it has one. */
  title: string | null;
}

/**
 * What runs in a chat now: its turn (or a card that waits), its agents and commands in the
 * background, its terminal. `terminal` is left out where the action keeps it (Open in terminal).
 */
export function chatWork(session: LiveSession | undefined, terminal: boolean): ChatWork[] {
  const out: ChatWork[] = [];
  if (session?.working || (session?.running && session.openCards.length > 0))
    out.push({ key: 'turn', kind: 'turn', title: null });
  for (const task of session?.running ? session.parts.activity.stoppable : [])
    out.push({
      key: `task:${task.taskId}`,
      kind: isAgentWork(task.kind) ? 'agent' : 'command',
      title: task.title || task.workflowName || task.subagentType || null,
    });
  if (terminal && session?.timeline.terminal != null)
    out.push({ key: 'terminal', kind: 'terminal', title: null });
  return out;
}

/** The chat has a conversation to branch, resume or export: a message was sent. */
export function hasConversation(session: LiveSession | undefined, storedTitle: string): boolean {
  const said = session?.timeline.items.some((item) => item.kind === 'user' || item.kind === 'injected');
  // Until its history is read, the title its first message gave it says so.
  return said === true || (session?.loaded !== true && storedTitle.trim() !== '');
}
