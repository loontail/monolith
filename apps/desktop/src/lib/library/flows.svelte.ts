// The library's two dialogs as state (W4-06): a change, and a plugin's options. The store
// (store.svelte.ts) moves them from phase to phase; the components only show them.

import type { CommandError, ProjectId } from '$lib/runtime/types';
import type { LibraryAction, LibraryOutcome, LibraryPreview, OptionsSaved, PluginOptions } from './port';

/** What a click hands the store (a DOM event; tests pass `{ isTrusted: true }`). */
export interface UserEvent {
  readonly isTrusted: boolean;
}

/** The user's click, or nothing. */
export function clicked(event: UserEvent | null | undefined): boolean {
  return event?.isTrusted === true;
}

/** Where a change stands. */
export type Phase = 'loading' | 'review' | 'ownSetup' | 'running' | 'shown' | 'done' | 'failed';

/** The dialog of one change. */
export class ActionFlow {
  phase = $state<Phase>('loading');
  action = $state.raw<LibraryAction>({ kind: 'marketplaceUpdate', name: '' });
  preview = $state.raw<LibraryPreview | null>(null);
  outcome = $state.raw<LibraryOutcome | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** The user chose to share a project install with everyone who uses the repository. */
  share = $state(false);
  /** The project the change runs in (project and local scopes). */
  projectId = $state<ProjectId | null>(null);
  /** The scope or an option was changed and its preview is on its way: nothing can run. */
  planning = $state(false);

  constructor(action: LibraryAction, projectId: ProjectId | null) {
    this.action = action;
    this.projectId = projectId;
  }
}

/** The dialog of a plugin's options. */
export class OptionsFlow {
  phase = $state<'loading' | 'form' | 'ownSetup' | 'saving' | 'saved' | 'failed'>('loading');
  options = $state.raw<PluginOptions | null>(null);
  result = $state.raw<OptionsSaved | null>(null);
  error = $state.raw<CommandError | null>(null);
  /** What the user typed, by option; cleared as soon as it was handed over. */
  typed = $state<Record<string, string>>({});

  constructor(
    readonly id: string,
    readonly projectId: ProjectId | null,
  ) {}
}
