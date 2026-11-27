// What the language-server features show and wait for (W4-10): the edit preview (rename,
// code actions, a solicited `applyEdit`), the code-action menu and the Output dialog. A
// preview applies only from a click the browser marks as the user's (`isTrusted`).

import type { EditPlan } from './edits';
import type { CodeAction } from './protocol';
import type { ServerMessage } from './server.svelte';

/** A click's event (tests pass `{ isTrusted: true }`). */
export interface UserEvent {
  readonly isTrusted: boolean;
}

export interface PendingPreview {
  plan: EditPlan;
  resolve: (apply: boolean) => void;
}

export interface PendingActions {
  /** Viewport coordinates of the cursor. */
  at: { x: number; y: number };
  items: CodeAction[];
  resolve: (action: CodeAction | null) => void;
  /** Gives the caret back where the menu closes without a pick. */
  back?: () => void;
}

export class LspUi {
  preview = $state.raw<PendingPreview | null>(null);
  actions = $state.raw<PendingActions | null>(null);
  output = $state.raw<{ name: string; text: string; messages: ServerMessage[] } | null>(null);

  /** Shows the preview; resolves true only after the user's Apply. */
  ask(plan: EditPlan): Promise<boolean> {
    this.preview?.resolve(false);
    return new Promise((resolve) => {
      this.preview = { plan, resolve };
    });
  }

  /** The preview's buttons: Apply needs the user's click; Cancel and Esc need nothing. */
  answer(apply: boolean, event?: UserEvent | null): void {
    const p = this.preview;
    if (!p) return;
    if (apply && event?.isTrusted !== true) return;
    this.preview = null;
    p.resolve(apply);
  }

  pick(at: { x: number; y: number }, items: CodeAction[], back?: () => void): Promise<CodeAction | null> {
    this.actions?.resolve(null);
    return new Promise((resolve) => {
      this.actions = { at, items, resolve, back };
    });
  }

  /**
   * The menu's pick (it opened from the user's Ctrl+.). A picked edit still waits for the
   * preview's Apply, which is the click that writes.
   */
  choose(action: CodeAction | null): void {
    const a = this.actions;
    if (!a) return;
    this.actions = null;
    a.resolve(action);
  }
}

export const lspUi = new LspUi();
