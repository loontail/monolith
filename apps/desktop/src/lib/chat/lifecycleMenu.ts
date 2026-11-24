// The lifecycle actions of a chat as the chat menu and the sidebar row's ⋯ menu list them
// (W3-08; ux-audit P1-8): which ones show, in which group, and which are off now and why.
// The components render them and run each on the user's click (stores/chatActions).

import type { MessageKey } from '$lib/i18n/en';
import type { SessionListItem } from '$lib/ipc/client';
import { cliSessionId } from './lifecycle';

export type LifecycleActionId =
  'compact' | 'recap' | 'copyId' | 'openFolder' | 'export' | 'archive' | 'unarchive' | 'delete';

export interface LifecycleAction {
  id: LifecycleActionId;
  label: MessageKey;
  hint: MessageKey | null;
  /** Off now (the hint says why when it is not the usual one). */
  disabled: boolean;
  /** Items of one group sit together; a separator comes before a new group. */
  group: 'session' | 'chat' | 'danger';
}

/** What the menu knows about the chat's live state. */
export interface LiveFacts {
  running: boolean;
  /** A turn runs (the session commands wait for its end). */
  working: boolean;
  /** A send or control is on its way. */
  busy: boolean;
}

/**
 * The actions of `chat` in `where`: the header menu has the session commands (Compact
 * now, Recap) and leaves Open folder to the worktree item for worktree chats; the row menu
 * has no session commands. `available` is false while the build has no runtime.
 */
export function lifecycleActions(
  chat: SessionListItem,
  live: LiveFacts | null,
  where: 'header' | 'row',
  available = true,
  busy = false,
): LifecycleAction[] {
  const out: LifecycleAction[] = [];
  const terminal = chat.session.transport === 'pty';
  if (where === 'header') {
    const waits = live?.working === true;
    const off = !available || terminal || waits || live?.busy === true;
    const hint = (usual: MessageKey): MessageKey => (waits ? 'lifecycle.afterTurn' : usual);
    out.push({
      id: 'compact',
      label: 'lifecycle.compact',
      hint: hint('lifecycle.compactHint'),
      disabled: off,
      group: 'session',
    });
    out.push({
      id: 'recap',
      label: 'lifecycle.recap',
      hint: hint('lifecycle.recapHint'),
      disabled: off,
      group: 'session',
    });
  }
  out.push({
    id: 'copyId',
    label: 'lifecycle.copyId',
    hint: 'lifecycle.copyIdHint',
    disabled: cliSessionId(chat) === null,
    group: 'chat',
  });
  if (where === 'row' || !chat.session.worktreeId)
    out.push({
      id: 'openFolder',
      label: 'lifecycle.openFolder',
      hint: 'lifecycle.openFolderHint',
      disabled: !available,
      group: 'chat',
    });
  out.push({
    id: 'export',
    label: 'lifecycle.export',
    hint: 'lifecycle.exportHint',
    disabled: !available || busy,
    group: 'chat',
  });
  out.push(
    chat.session.archived
      ? {
          id: 'unarchive',
          label: 'lifecycle.unarchive',
          hint: 'lifecycle.unarchiveHint',
          disabled: !available || busy,
          group: 'chat',
        }
      : {
          id: 'archive',
          label: 'lifecycle.archive',
          hint: 'lifecycle.archiveHint',
          disabled: !available || busy,
          group: 'chat',
        },
  );
  out.push({
    id: 'delete',
    label: 'lifecycle.delete',
    hint: 'lifecycle.deleteHint',
    disabled: !available,
    group: 'danger',
  });
  return out;
}
