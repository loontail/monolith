// The parts of the Language Server Protocol (3.17) Monolith's client reads and writes itself
// (W4-10). `@codemirror/lsp-client` brings its own types for what it handles; these cover the
// own extensions: edits, diagnostics, hover, code actions and server requests.

export interface Position {
  line: number;
  /** UTF-16 code units, as JavaScript strings count. */
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Location {
  uri: string;
  range: Range;
}

export interface TextEdit {
  range: Range;
  newText: string;
}

export interface TextDocumentEdit {
  textDocument: { uri: string; version?: number | null };
  edits: TextEdit[];
}

export type FileOperation =
  | { kind: 'create'; uri: string }
  | { kind: 'rename'; oldUri: string; newUri: string }
  | { kind: 'delete'; uri: string };

export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: (TextDocumentEdit | FileOperation)[];
}

export interface Diagnostic {
  range: Range;
  /** 1 error, 2 warning, 3 information, 4 hint. */
  severity?: number;
  code?: string | number;
  source?: string;
  message: string;
  data?: unknown;
}

export interface PublishDiagnosticsParams {
  uri: string;
  version?: number | null;
  diagnostics: Diagnostic[];
}

export interface MarkupContent {
  kind: 'markdown' | 'plaintext';
  value: string;
}

export type MarkedString = string | { language: string; value: string };

export interface Hover {
  contents: MarkupContent | MarkedString | MarkedString[];
  range?: Range;
}

export interface Command {
  title: string;
  command: string;
  arguments?: unknown[];
}

export interface CodeAction {
  title: string;
  kind?: string;
  diagnostics?: Diagnostic[];
  isPreferred?: boolean;
  disabled?: { reason: string };
  edit?: WorkspaceEdit;
  command?: Command;
  data?: unknown;
}

export interface ApplyWorkspaceEditParams {
  label?: string;
  edit: WorkspaceEdit;
}

export interface ApplyWorkspaceEditResult {
  applied: boolean;
  failureReason?: string;
}

export interface ShowDocumentParams {
  uri: string;
  external?: boolean;
  takeFocus?: boolean;
  selection?: Range;
}

/** A JSON-RPC error a handler throws back to the server. */
export class ResponseError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export const METHOD_NOT_FOUND = -32601;
export const REQUEST_FAILED = -32803;

/** The offsets where each line of `text` starts (lines end at CRLF, LF or CR, as LSP's do). */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    } else if (c === 10) starts.push(i + 1);
  }
  return starts;
}

/** The offset of an LSP position in `text` (clamped to its line), given `lineStarts(text)`. */
export function offsetAt(text: string, starts: readonly number[], pos: Position): number {
  if (pos.line >= starts.length) return text.length;
  const start = starts[pos.line] ?? 0;
  const next = pos.line + 1 < starts.length ? (starts[pos.line + 1] ?? text.length) : text.length;
  let end = next;
  // The line's own text, without its break.
  if (end > start && text.charCodeAt(end - 1) === 10) end--;
  if (end > start && text.charCodeAt(end - 1) === 13) end--;
  return Math.min(start + Math.max(0, pos.character), end);
}

/**
 * `edits` applied to `text` (positions refer to `text` as it is). Overlapping edits are
 * refused (the protocol forbids them), so a bad edit list changes nothing.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  const starts = lineStarts(text);
  const spans = edits
    .map((e, i) => ({
      from: offsetAt(text, starts, e.range.start),
      to: offsetAt(text, starts, e.range.end),
      e,
      i,
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.i - b.i);
  for (let k = 1; k < spans.length; k++) {
    const prev = spans[k - 1];
    const cur = spans[k];
    if (prev && cur && cur.from < prev.to) throw new Error('overlapping edits');
  }
  let out = '';
  let at = 0;
  for (const s of spans) {
    if (s.to < s.from) throw new Error('an edit ends before it starts');
    out += text.slice(at, s.from) + s.e.newText;
    at = s.to;
  }
  return out + text.slice(at);
}
