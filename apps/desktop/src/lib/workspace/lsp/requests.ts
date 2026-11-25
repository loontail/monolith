// Requests a language server sends the client (W4-10). Monolith answers them itself, from the
// user's actions only:
//
// - `workspace/applyEdit` is applied only inside a command the user started (a code action's
//   command): then it becomes a preview, and only Apply writes. Any other is answered
//   `applied: false` and changes nothing.
// - `window/showDocument`: an external address goes to the link dialog (opening is the user's
//   click there); a file inside the folder's roots opens as a tab; anything else is refused.
// - `window/showMessageRequest` keeps the message for the server's Output (no notice: nothing the
//   user did is behind it); no action is picked for the user (null).
// - Configuration and capability bookkeeping get neutral answers; anything else is "method
//   not found".

import type { ServerRequestHandler } from './transport';
import {
  type ApplyWorkspaceEditParams,
  type ApplyWorkspaceEditResult,
  METHOD_NOT_FOUND,
  ResponseError,
  type ShowDocumentParams,
  type WorkspaceEdit,
} from './protocol';

export const UNSOLICITED = "Monolith applies a language server's edits only from a command the user started.";

export interface RequestDeps {
  /** The folder's URI and name (`workspace/workspaceFolders`). */
  rootUri: string;
  folderName: string;
  /** The label of the user's command that is running now, or null (no edit is solicited). */
  solicited(): string | null;
  /** Shows the edit as a preview; resolves with what the user's Apply (or Cancel) did. */
  preview(edit: WorkspaceEdit, label: string): Promise<ApplyWorkspaceEditResult>;
  /** A file URI inside the roots: open it as a tab. False when it is outside them. */
  openFile(uri: string, takeFocus: boolean): Promise<boolean>;
  /** An external address: the link dialog (the user decides there). */
  openExternal(uri: string): void;
  /** `window/showMessageRequest`: kept for Output, never answered for the user. */
  showMessage(type: number, message: string): void;
  /** `workspace/diagnostic/refresh`: the files pulled so far are pulled again. */
  refreshDiagnostics?(): void;
}

const NEUTRAL = new Set([
  'client/registerCapability',
  'client/unregisterCapability',
  'window/workDoneProgress/create',
  'workspace/semanticTokens/refresh',
  'workspace/inlayHint/refresh',
  'workspace/inlineValue/refresh',
  'workspace/codeLens/refresh',
  'workspace/foldingRange/refresh',
]);

export function serverRequests(deps: RequestDeps): ServerRequestHandler {
  return async (method, params) => {
    switch (method) {
      case 'workspace/applyEdit': {
        const p = (params ?? {}) as ApplyWorkspaceEditParams;
        const label = deps.solicited();
        if (label === null || !p.edit) return { applied: false, failureReason: UNSOLICITED };
        return deps.preview(p.edit, p.label || label);
      }
      case 'window/showDocument': {
        const p = (params ?? {}) as ShowDocumentParams;
        const uri = typeof p.uri === 'string' ? p.uri : '';
        if (/^https?:\/\//iu.test(uri)) {
          deps.openExternal(uri);
          return { success: false };
        }
        if (/^file:/iu.test(uri) && !p.external)
          return { success: await deps.openFile(uri, p.takeFocus === true) };
        return { success: false };
      }
      case 'window/showMessageRequest': {
        const p = (params ?? {}) as { type?: number; message?: string };
        if (typeof p.message === 'string') deps.showMessage(p.type ?? 3, p.message);
        return null;
      }
      case 'workspace/configuration': {
        const items = (params as { items?: unknown[] } | null)?.items;
        return Array.isArray(items) ? items.map(() => null) : [];
      }
      case 'workspace/workspaceFolders':
        return [{ uri: deps.rootUri, name: deps.folderName }];
      case 'workspace/diagnostic/refresh':
        deps.refreshDiagnostics?.();
        return null;
      default:
        if (NEUTRAL.has(method)) return null;
        throw new ResponseError(METHOD_NOT_FOUND, `Monolith does not handle ${method}`);
    }
  };
}
