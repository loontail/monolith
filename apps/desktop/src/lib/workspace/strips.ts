// The one strip under a file's header: the first of the table that applies, and
// what can be done about it. Pure; components/file/FileStrip.svelte draws it and acts.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { FileAccess } from '$lib/ipc/bindings';
import type { FileMode } from '$lib/layout/strip';
import { editorMode } from './modes';
import type { DocStatus } from './store.svelte';

/** What the file's language server needs from the user, in Edit (2.7, strips 12 to 14). */
export type ServerStrip =
  /** It crashed twice, or could not start. */
  | { kind: 'stopped'; name: string }
  /** The folder has no Monolith trust, and a server is on for the language. */
  | { kind: 'untrusted' }
  /** Its program lies in the folder itself. */
  | { kind: 'review'; name: string };

/** What a strip is decided from; `FileDoc` is one. */
export interface StripState {
  status: DocStatus;
  isDirty: boolean;
  conflict: null | 'changed' | 'deleted';
  deleted: boolean;
  askOverwrite: boolean;
  saveError: string | null;
  /** Edits of last time came back from their draft (an unsaved new file's come back silently). */
  restored: boolean;
  lossy: boolean;
  access: FileAccess;
  comparing: boolean;
  /** The encoding it was read in. */
  encoding: string;
  /** The encoding of a Save with that was not written; null: the save was in its own. */
  tried: string | null;
  /** Its root is read-only. */
  readOnlyRoot: boolean;
  /** Its root is the file itself (the app's licences). */
  fileRoot: boolean;
  /** The default app may open it (the core's answer: never programs and scripts). */
  defaultApp: boolean;
  /** What the tab shows; Blame is Edit with who wrote each line. */
  mode: FileMode;
  /** The language server's want, where it has one. */
  server?: ServerStrip | null;
}

export type StripAction =
  | 'compare'
  | 'back'
  | 'takeDisk'
  | 'keepMine'
  | 'closeTab'
  | 'saveAgain'
  | 'notNow'
  | 'overwrite'
  | 'retry'
  | 'reopen'
  | 'reveal'
  | 'openDefault'
  | 'discard'
  | 'save'
  | 'output'
  | 'restart'
  | 'trust'
  | 'review';

export interface FileStripModel {
  id:
    | 'changed'
    | 'deleted'
    | 'readOnly'
    | 'notSaved'
    | 'restored'
    | 'lossy'
    | 'guarded'
    | 'managed'
    | 'linked'
    | 'root'
    | 'large'
    | 'serverStopped'
    | 'untrusted'
    | 'review'
    | 'unsaved';
  tone: 'attention' | 'error' | null;
  text: MessageKey;
  params?: Record<string, string>;
  /** Why a save failed, where the text has a place for it. */
  reason?: MessageKey;
  /** The last one is the one that is meant. */
  actions: readonly StripAction[];
}

const REASONS: Readonly<Record<string, MessageKey>> = {
  inUse: 'file.reason.inUse',
  lossy: 'file.reason.lossy',
  denied: 'file.reason.denied',
  notFound: 'file.reason.notFound',
  readOnly: 'file.reason.readOnly',
};

/** The strip that shows; null: there is nothing to say. */
export function fileStrip(s: StripState): FileStripModel | null {
  if (s.conflict === 'changed')
    return {
      id: 'changed',
      tone: 'attention',
      text: 'file.strip.changed',
      actions: [s.comparing ? 'back' : 'compare', 'takeDisk', 'keepMine'],
    };
  if (s.conflict === 'deleted' || (s.deleted && s.status === 'ready'))
    return {
      id: 'deleted',
      tone: 'attention',
      text: 'file.strip.deleted',
      actions: ['closeTab', 'saveAgain'],
    };
  if (s.askOverwrite)
    return {
      id: 'readOnly',
      tone: 'attention',
      text: 'file.strip.readOnly',
      actions: ['notNow', 'overwrite'],
    };
  if (s.saveError)
    return {
      id: 'notSaved',
      tone: 'error',
      text: 'file.strip.notSaved',
      reason: REASONS[s.saveError] ?? 'file.reason.other',
      // What could not hold the text is the encoding that was tried.
      params: { encoding: s.tried ?? s.encoding },
      actions: ['retry'],
    };
  if (s.restored && s.isDirty)
    return { id: 'restored', tone: null, text: 'file.strip.restored', actions: ['discard', 'save'] };
  if (!editorMode(s.mode))
    return s.isDirty ? { id: 'unsaved', tone: null, text: 'file.strip.unsaved', actions: ['save'] } : null;
  if (s.status === 'tooLarge')
    return {
      id: 'large',
      tone: null,
      text: 'file.strip.large',
      actions: s.defaultApp ? ['openDefault'] : [],
    };
  if (s.status !== 'ready') return null;
  if (s.lossy)
    return {
      id: 'lossy',
      tone: null,
      text: 'file.strip.lossy',
      params: { encoding: s.encoding },
      actions: ['reopen'],
    };
  if (s.access === 'guarded') return { id: 'guarded', tone: null, text: 'file.strip.guarded', actions: [] };
  if (s.access === 'viewOnly')
    return { id: 'managed', tone: null, text: 'file.strip.managed', actions: ['reveal'] };
  if (s.access === 'linked')
    return { id: 'linked', tone: null, text: 'file.strip.linked', actions: ['reveal'] };
  if (s.access === 'readOnlyRoot' || s.readOnlyRoot)
    return {
      id: 'root',
      tone: null,
      text: s.fileRoot ? 'file.strip.rootFile' : 'file.strip.root',
      actions: [],
    };
  return serverStrip(s.server ?? null);
}

/** Strips 12 to 14: what the file's language server waits for. */
function serverStrip(server: ServerStrip | null): FileStripModel | null {
  switch (server?.kind) {
    case 'stopped':
      return {
        id: 'serverStopped',
        tone: null,
        text: 'file.strip.serverStopped',
        params: { server: server.name },
        actions: ['output', 'restart'],
      };
    case 'untrusted':
      return { id: 'untrusted', tone: null, text: 'file.strip.untrusted', actions: ['trust'] };
    case 'review':
      return {
        id: 'review',
        tone: null,
        text: 'file.strip.review',
        params: { server: server.name },
        actions: ['review'],
      };
    default:
      return null;
  }
}
