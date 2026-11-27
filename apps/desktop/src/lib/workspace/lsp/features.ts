// The editor's language-server features (W4-10), as CodeMirror extensions on an LSPClient.
//
// From `@codemirror/lsp-client` 6.3.1: completion (through the editor's one completion
// source, `editorCompletion`), signature help, go to definition (F12) and implementation
// (Ctrl+F12), document formatting (Shift+Alt+F) and diagnostics (with gutter marks).
//
// Monolith's own, over `LSPClient.request`:
// - references (Shift+F12), listed in the Files panel (files-editor.md 2.3);
// - hover, drawn by the safe Markdown renderer (no HTML string; brief §9.2);
// - rename (F2) and code actions (Ctrl+.), whose edits become a preview the user applies
//   (edits.ts), never a direct write; a code action's command runs with its
//   `workspace/applyEdit` solicited (requests.ts);
// - the client capabilities those need.
//
// Deferred (ide-program W4-10 "own extensions"): document symbols (outline, breadcrumbs),
// workspace symbols (Ctrl+T, which W4-05's quick open owns) and inlay hints.

import { completeAnyWord, type CompletionSource } from '@codemirror/autocomplete';
import { lintGutter } from '@codemirror/lint';
import {
  formatDocument,
  jumpToDefinition,
  jumpToImplementation,
  type LSPClient,
  type LSPClientExtension,
  LSPPlugin,
  serverCompletionSource,
  serverDiagnostics,
  signatureHelp,
} from '@codemirror/lsp-client';
import { Compartment, EditorState, type Extension, Facet } from '@codemirror/state';
import { type Command, EditorView, hoverTooltip, keymap, showDialog, type Tooltip } from '@codemirror/view';
import { mount, unmount } from 'svelte';
import HoverCard from '$lib/components/workspace/lsp/HoverCard.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import type { TabTarget } from '$lib/layout/strip';
import { docOffset } from './edits';
import { problemCard, stepProblem } from './problemCard';
import type {
  ApplyWorkspaceEditResult,
  CodeAction,
  Command as LspCommand,
  Diagnostic,
  Hover,
  Location,
  MarkedString,
  MarkupContent,
  Range,
  WorkspaceEdit,
} from './protocol';

const t = i18n.t;

/** What failed, in the server's words (text only). */
function why(e: unknown): string {
  return (e as { message?: string })?.message ?? String(e);
}

/**
 * Whether the server may answer `provider` (lsp-client's own check is internal): false only
 * once the server's capabilities are known and lack it.
 */
export function serves(client: LSPClient, provider: string): boolean {
  const caps = client.serverCapabilities as Record<string, unknown> | null;
  return !caps || !!caps[provider];
}

/** Each buffer's language-server extensions (empty until its server runs). */
export const lspSlot = new Compartment();

/**
 * The editor's completion source (EDITOR_EXTENSIONS 'words'): the server's completions when a
 * server serves the file, else the words of the file.
 */
export const editorCompletion: CompletionSource = (context) => {
  const plugin = context.view ? LSPPlugin.get(context.view) : null;
  return plugin ? serverCompletionSource(context) : completeAnyWord(context);
};

/** What the features need from the running server (server.svelte.ts). */
export interface FeatureHost {
  readonly client: LSPClient;
  /** Plans the edit, shows the preview and applies it on the user's click. */
  previewEdit(edit: WorkspaceEdit, label: string): Promise<ApplyWorkspaceEditResult>;
  /** Runs `fn` (a command the user picked) with the server's `applyEdit` solicited. */
  solicit<T>(label: string, fn: () => Promise<T>): Promise<T>;
  /** The diagnostics the server published for a file (quick fixes need them). */
  diagnostics(uri: string): Diagnostic[];
  /** Shows the code-action menu at the cursor; resolves with the pick, or null. */
  pickAction(view: EditorView, actions: CodeAction[]): Promise<CodeAction | null>;
  /** The view's file may be edited. */
  writable(view: EditorView): boolean;
  /** The user is about to jump to another place (back leads here). */
  mark(): void;
  notify(kind: 'info' | 'error', text: string): void;
  /** A URI as a file of the folder's roots; null outside them. */
  resolve(uri: string): Promise<TabTarget | null>;
  /** Where the references show (the Files panel's References). */
  references: ReferenceSink;
}

/** One place a symbol is used, as the References list shows it. */
export interface ReferencePlace {
  target: TabTarget;
  /** 1-based. */
  line: number;
  /** UTF-16 columns of the line, the end outside. */
  columns: readonly [number, number];
}

export interface ReferenceSink {
  /** A request starts ("Looking"); its answer goes to what this returns, dropped once a newer one started. */
  looking(symbol: string, retry: () => void): ReferenceReply;
}

export interface ReferenceReply {
  found(items: readonly ReferencePlace[]): void;
  failed(): void;
}

/** References listed at most. */
const REFERENCES_MAX = 2000;

/** The server's locations as places of the folder's roots, in its order; the rest are left out. */
export async function placesOf(
  locations: readonly Location[],
  resolve: (uri: string) => Promise<TabTarget | null>,
): Promise<ReferencePlace[]> {
  const targets = new Map<string, Promise<TabTarget | null>>();
  const out: ReferencePlace[] = [];
  for (const loc of locations.slice(0, REFERENCES_MAX)) {
    let target = targets.get(loc.uri);
    if (!target) {
      target = resolve(loc.uri);
      targets.set(loc.uri, target);
    }
    const found = await target;
    if (!found) continue;
    const { start, end } = loc.range;
    const to = end.line === start.line ? Math.max(end.character, start.character) : start.character;
    out.push({ target: found, line: start.line + 1, columns: [start.character, to] });
  }
  return out;
}

/** Shift+F12: the uses of the symbol at the caret, in the Files panel's References. */
function referencesCommand(host: FeatureHost): Command {
  return (view) => {
    const plugin = LSPPlugin.get(view);
    if (!plugin || !serves(plugin.client, 'referencesProvider')) return false;
    const at = view.state.selection.main.head;
    const word = view.state.wordAt(at);
    const symbol = word ? view.state.sliceDoc(word.from, word.to) : '';
    host.mark();
    const run = (): void => {
      void (async () => {
        const reply = host.references.looking(symbol, run);
        plugin.client.sync();
        try {
          const locations = await plugin.client.request<unknown, Location[] | null>(
            'textDocument/references',
            {
              textDocument: { uri: plugin.uri },
              position: plugin.toPosition(at),
              context: { includeDeclaration: true },
            },
          );
          reply.found(await placesOf(locations ?? [], (uri) => host.resolve(uri)));
        } catch {
          reply.failed();
        }
      })();
    };
    run();
    return true;
  };
}

/** The capabilities Monolith's own features add to lsp-client's. */
const capabilities: LSPClientExtension = {
  clientCapabilities: {
    workspace: {
      applyEdit: true,
      workspaceEdit: { documentChanges: true, failureHandling: 'abort' },
      configuration: true,
      workspaceFolders: true,
    },
    window: { showDocument: { support: true } },
    textDocument: {
      codeAction: {
        codeActionLiteralSupport: {
          codeActionKind: {
            valueSet: [
              '',
              'quickfix',
              'refactor',
              'refactor.extract',
              'refactor.inline',
              'refactor.rewrite',
              'source',
              'source.organizeImports',
              'source.fixAll',
            ],
          },
        },
        isPreferredSupport: true,
        disabledSupport: true,
        dataSupport: true,
        resolveSupport: { properties: ['edit'] },
      },
      publishDiagnostics: { dataSupport: true },
      // Pulled where a server offers it (diagnostics.ts): the Svelte server keeps its compiler's
      // errors for pull.
      diagnostic: { dynamicRegistration: false, relatedDocumentSupport: false },
    },
  },
};

// ---- Hover ----

function markdownOf(value: MarkedString): string {
  if (typeof value === 'string') return value;
  return `\`\`\`${value.language || ''}\n${value.value}\n\`\`\``;
}

/** A hover's contents as Markdown for the safe renderer (plain text shows as a code block). */
export function hoverMarkdown(contents: Hover['contents']): string {
  if (Array.isArray(contents))
    return contents
      .map(markdownOf)
      .filter((s) => s.trim())
      .join('\n\n');
  if (typeof contents === 'object' && contents !== null && 'kind' in contents) {
    const m = contents as MarkupContent;
    return m.kind === 'markdown' ? m.value : `\`\`\`\n${m.value}\n\`\`\``;
  }
  return markdownOf(contents as MarkedString);
}

export async function hoverSource(view: EditorView, pos: number): Promise<Tooltip | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin || !serves(plugin.client, 'hoverProvider')) return null;
  plugin.client.sync();
  let result: Hover | null;
  try {
    result = await plugin.client.request<unknown, Hover | null>('textDocument/hover', {
      position: plugin.toPosition(pos),
      textDocument: { uri: plugin.uri },
    });
  } catch {
    return null;
  }
  if (!result?.contents) return null;
  const markdown = hoverMarkdown(result.contents);
  if (!markdown.trim()) return null;
  const doc = view.state.doc;
  const range = result.range;
  return {
    pos: range ? Math.min(docOffset(doc, range.start), pos) : pos,
    end: range ? Math.max(docOffset(doc, range.end), pos) : pos,
    above: true,
    create() {
      const dom = document.createElement('div');
      dom.className = 'cm-lsp-hover';
      const card = mount(HoverCard, { target: dom, props: { markdown } });
      return { dom, destroy: () => void unmount(card) };
    },
  };
}

// ---- Rename ----

export async function requestRename(
  host: FeatureHost,
  view: EditorView,
  at: number,
  newName: string,
): Promise<void> {
  const plugin = LSPPlugin.get(view);
  if (!plugin) return;
  plugin.client.sync();
  let edit: WorkspaceEdit | null;
  try {
    edit = await plugin.client.request<unknown, WorkspaceEdit | null>('textDocument/rename', {
      textDocument: { uri: plugin.uri },
      position: plugin.toPosition(at),
      newName,
    });
  } catch (e) {
    host.notify('error', t('lsp.msg.renameFailed', { reason: why(e) }));
    return;
  }
  if (!edit) {
    host.notify('info', t('lsp.msg.nothingToRename'));
    return;
  }
  await host.previewEdit(edit, t('lsp.msg.renameTo', { name: newName }));
}

/** F2: asks for the new name, then shows the server's edits as a preview. */
export function renameCommand(host: FeatureHost): Command {
  return (view) => {
    const plugin = LSPPlugin.get(view);
    if (!plugin || !serves(plugin.client, 'renameProvider')) return false;
    const head = view.state.selection.main.head;
    const word = view.state.wordAt(head);
    if (!word) return false;
    if (!host.writable(view)) {
      host.notify('info', t('lsp.msg.readOnly'));
      return true;
    }
    const current = view.state.sliceDoc(word.from, word.to);
    const { close, result } = showDialog(view, {
      label: t('lsp.rename.label'),
      input: { name: 'name', value: current, spellcheck: 'false', autocomplete: 'off' },
      focus: true,
      submitLabel: t('lsp.rename.preview'),
      class: 'cm-lsp-rename-panel',
    });
    void result.then((form) => {
      view.dispatch({ effects: close });
      const value = (form?.elements.namedItem('name') as HTMLInputElement | null)?.value.trim();
      if (form && value && value !== current) void requestRename(host, view, word.from, value);
      view.focus();
    });
    return true;
  };
}

// ---- Code actions ----

function overlaps(d: Diagnostic, range: Range): boolean {
  return d.range.start.line <= range.end.line && d.range.end.line >= range.start.line;
}

/** Runs a picked action: its edit (as a preview), then its command (edits solicited). */
export async function runAction(host: FeatureHost, action: CodeAction): Promise<void> {
  if (action.disabled) {
    host.notify('info', action.disabled.reason);
    return;
  }
  let a = action;
  const client = host.client;
  const resolvable = (
    client.serverCapabilities?.codeActionProvider as { resolveProvider?: boolean } | undefined
  )?.resolveProvider;
  if (!a.edit && !a.command && resolvable) {
    try {
      a = (await client.request<CodeAction, CodeAction>('codeAction/resolve', a)) ?? a;
    } catch {
      // The action as listed.
    }
  }
  if (a.edit) {
    const r = await host.previewEdit(a.edit, a.title);
    if (!r.applied) return;
  }
  const command: LspCommand | undefined = a.command;
  if (command) {
    try {
      await host.solicit(a.title, () =>
        client.request('workspace/executeCommand', {
          command: command.command,
          arguments: command.arguments,
        }),
      );
    } catch (e) {
      host.notify('error', t('lsp.msg.commandFailed', { title: a.title, reason: why(e) }));
    }
  }
}

/** Ctrl+.: the server's code actions (quick fixes first) for the selection. */
export function codeActionCommand(host: FeatureHost): Command {
  return (view) => {
    const plugin = LSPPlugin.get(view);
    if (!plugin || !serves(plugin.client, 'codeActionProvider')) return false;
    const sel = view.state.selection.main;
    const range: Range = { start: plugin.toPosition(sel.from), end: plugin.toPosition(sel.to) };
    const diagnostics = host.diagnostics(plugin.uri).filter((d) => overlaps(d, range));
    plugin.client.sync();
    void (async () => {
      let actions: (CodeAction | LspCommand)[] | null;
      try {
        actions = await plugin.client.request<unknown, (CodeAction | LspCommand)[] | null>(
          'textDocument/codeAction',
          {
            textDocument: { uri: plugin.uri },
            range,
            context: { diagnostics, triggerKind: 1 },
          },
        );
      } catch (e) {
        host.notify('error', t('lsp.msg.actionsFailed', { reason: why(e) }));
        return;
      }
      // A bare Command (older servers) is an action with only that command.
      const list: CodeAction[] = (actions ?? []).map((a) =>
        typeof (a as LspCommand).command === 'string' && !('kind' in a) && !('edit' in a)
          ? { title: a.title, command: a as LspCommand }
          : (a as CodeAction),
      );
      list.sort(
        (a, b) =>
          Number(b.isPreferred === true) - Number(a.isPreferred === true) ||
          Number(b.kind === 'quickfix') - Number(a.kind === 'quickfix'),
      );
      if (list.length === 0) {
        host.notify('info', t('lsp.msg.noActions'));
        return;
      }
      if (!host.writable(view)) {
        host.notify('info', t('lsp.msg.readOnly'));
        return;
      }
      const picked = await host.pickAction(view, list);
      if (picked) await runAction(host, picked);
    })();
    return true;
  };
}

/** Formatting, only where the file may be written. */
function formatCommand(host: FeatureHost): Command {
  return (view) => (host.writable(view) ? formatDocument(view) : false);
}

/** A jump: the way back is kept. */
const jump =
  (host: FeatureHost, command: Command): Command =>
  (view) => {
    host.mark();
    return command(view);
  };

// ---- What the editor's menu offers ----

type EditorCommand = 'definition' | 'references' | 'rename' | 'quickFix' | 'format';

/** The language server's commands for a text, and which of them it serves. */
export interface EditorCommands extends Readonly<Record<EditorCommand, () => boolean>> {
  readonly run: Readonly<Record<EditorCommand, Command>>;
}

export const editorCommands = Facet.define<EditorCommands>();

function commandsOf(host: FeatureHost): EditorCommands {
  const has = (provider: string) => () => serves(host.client, provider);
  return {
    definition: has('definitionProvider'),
    references: has('referencesProvider'),
    rename: has('renameProvider'),
    quickFix: has('codeActionProvider'),
    format: has('documentFormattingProvider'),
    run: {
      definition: jump(host, jumpToDefinition),
      references: referencesCommand(host),
      rename: renameCommand(host),
      quickFix: codeActionCommand(host),
      format: formatCommand(host),
    },
  };
}

/** Nothing in the app is under 12 px; CodeMirror's own panels are in percent. */
const SMALL = 'var(--fs-caption)';

const theme = EditorView.theme({
  '.cm-lsp-hover': { padding: '0' },
  '.cm-lsp-hover .md': { fontFamily: 'var(--font-sans)' },
  '.cm-lsp-hover pre': { maxWidth: '540px', overflowX: 'auto' },
  '.cm-lintRange-error, .cm-lintRange-warning, .cm-lintRange-info, .cm-lintRange-hint': {
    backgroundImage: 'none',
    textDecorationLine: 'underline',
    textDecorationStyle: 'wavy',
    textDecorationSkipInk: 'none',
    textUnderlineOffset: '3px',
  },
  '.cm-lintRange-error': { textDecorationColor: 'var(--error-text)' },
  '.cm-lintRange-warning': { textDecorationColor: 'var(--attention-text)' },
  '.cm-lintRange-info, .cm-lintRange-hint': { textDecorationColor: 'var(--fg-faint)' },
  // In the edge left of the numbers (editor/theme.ts), beside the middle of its line.
  '.cm-lint-marker': {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    content: 'none',
    margin: 'calc((var(--lh-code) - 8px) / 2) auto 0',
  },
  '.cm-lint-marker-error': { backgroundColor: 'var(--error-fill)' },
  '.cm-lint-marker-warning': {
    backgroundColor: 'var(--attention-fill)',
    boxShadow: 'inset 0 0 0 1px var(--edge-attention)',
  },
  '.cm-lint-marker-info': { backgroundColor: 'var(--fg-faint)' },
  '.cm-lintRange-active': { backgroundColor: 'var(--editor-flash)' },
  '.cm-lintPoint:after': { borderBottomColor: 'var(--error-text)' },
  '.cm-lintPoint-warning:after': { borderBottomColor: 'var(--attention-text)' },
  '.cm-lintPoint-info:after, .cm-lintPoint-hint:after': { borderBottomColor: 'var(--fg-faint)' },
  '.cm-tooltip-lint': { padding: '2px 0', fontSize: SMALL, fontFamily: 'var(--font-sans)' },
  '.cm-diagnosticSource': { fontSize: SMALL, color: 'var(--fg-muted)', opacity: '1' },
  '.cm-diagnosticAction': {
    backgroundColor: 'var(--selected-base)',
    color: 'var(--fg)',
    borderRadius: '6px',
    padding: '2px 8px',
    cursor: 'default',
  },
  '.cm-diagnosticAction:hover': { backgroundImage: 'linear-gradient(var(--hover), var(--hover))' },
  '.cm-diagnosticAction:active': { backgroundImage: 'linear-gradient(var(--pressed), var(--pressed))' },
  '.cm-diagnostic': { padding: '3px 8px', borderLeft: '3px solid transparent' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--error-fill)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--attention-fill)' },
  '.cm-diagnostic-info, .cm-diagnostic-hint': { borderLeftColor: 'var(--fg-faint)' },
  '.cm-lsp-signature-tooltip': { fontFamily: 'var(--font-mono)', fontSize: SMALL },
  '.cm-lsp-signature-tooltip .cm-lsp-documentation': { fontSize: SMALL },
  '.cm-lsp-signature-tooltip .cm-lsp-signature-num': { fontSize: SMALL, color: 'var(--fg-muted)' },
  '.cm-panel.cm-lsp-rename-panel': { padding: '6px 38px 6px 10px' },
  '.cm-panel.cm-lsp-rename-panel label': { fontSize: SMALL },
  '.cm-lsp-message': { fontSize: SMALL, padding: '4px 10px' },
});

/**
 * lsp-client's own words, in the app's: what it says under the text when a definition, a format or
 * the signature help the user asked for failed, and the name of its close button.
 */
export const clientPhrases = (): Extension =>
  EditorState.phrases.of({
    'Find definition failed': t('lsp.client.definitionFailed'),
    'Formatting request failed': t('lsp.client.formatFailed'),
    'Signature request failed': t('lsp.client.signatureFailed'),
    close: t('lsp.client.close'),
  });

/** Everything a server's client adds to the buffers it serves (LSPClient `extensions`). */
export function clientExtensions(host: FeatureHost): (Extension | LSPClientExtension)[] {
  const commands = commandsOf(host);
  return [
    capabilities,
    clientPhrases(),
    editorCommands.of(commands),
    serverDiagnostics(),
    lintGutter(),
    problemCard(),
    hoverTooltip(hoverSource, { hideOn: (tr) => tr.docChanged, hoverTime: 350 }),
    signatureHelp(),
    keymap.of([
      { key: 'F12', run: commands.run.definition, preventDefault: true },
      { key: 'Mod-F12', run: jump(host, jumpToImplementation), preventDefault: true },
      { key: 'Shift-F12', run: commands.run.references, preventDefault: true },
      { key: 'F2', run: commands.run.rename, preventDefault: true },
      { key: 'Shift-Alt-f', run: commands.run.format, preventDefault: true },
      { key: 'Mod-.', run: commands.run.quickFix, preventDefault: true },
      { key: 'F8', run: stepProblem(1), shift: stepProblem(-1), preventDefault: true },
    ]),
    theme,
    // Language servers never edit a read-only view through lsp-client's own paths either.
    EditorState.transactionFilter.of((tr) => (tr.isUserEvent('format') && tr.startState.readOnly ? [] : tr)),
  ];
}

export { formatDocument };
