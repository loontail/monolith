// A server's diagnostics as the editor and the Problems list show them (files-editor.md 2.15; LSP
// 3.17): what it pushes (`textDocument/publishDiagnostics`) and, where it offers them, what the client
// pulls (`textDocument/diagnostic`) a moment after it told the server about a file. A server may keep
// some only for pull: the Svelte server, which does not trust a project's own compiler, reports the
// compiler's errors only so (ADR 0031). A file shows both lists, each replaced by its own next one.
// Nothing here writes a file or answers a question; diagnostics are data (C11).

import type { Diagnostic } from './protocol';

/** A `textDocument/diagnostic` answer (only the parts read here). */
export type DiagnosticReport =
  { kind: 'full'; resultId?: string; items: Diagnostic[] } | { kind: 'unchanged'; resultId: string };

export interface DiagnosticDeps {
  /** The server offers pull diagnostics (`diagnosticProvider`). */
  pulls(): boolean;
  /** Asks the server; null when it could not answer. */
  ask(uri: string, previousResultId: string | null): Promise<DiagnosticReport | null>;
  /** What a file shows now. */
  deliver(uri: string, diagnostics: Diagnostic[], version: number | null): void;
  /** Ms after the last change before a file is pulled. */
  delayMs?: number;
}

/** Messages the client sends that tell the server about a file. */
const TOLD = /"method"\s*:\s*"textDocument\/(didOpen|didChange|didSave|didClose)"/u;
const URI = /"uri"\s*:\s*"((?:[^"\\]|\\.)*)"/u;

/** The method and the file of a message the client sends, read without parsing it all. */
export function toldOf(message: string): { what: 'open' | 'change' | 'save' | 'close'; uri: string } | null {
  const head = message.slice(0, 400);
  const method = TOLD.exec(head)?.[1];
  if (!method) return null;
  const raw = URI.exec(message.slice(0, 8192))?.[1];
  if (raw === undefined) return null;
  let uri: string;
  try {
    uri = JSON.parse(`"${raw}"`) as string;
  } catch {
    return null;
  }
  const what = ({ didOpen: 'open', didChange: 'change', didSave: 'save', didClose: 'close' } as const)[
    method as 'didOpen' | 'didChange' | 'didSave' | 'didClose'
  ];
  return { what, uri };
}

export class ServerDiagnostics {
  readonly #deps: DiagnosticDeps;
  readonly #pushed = new Map<string, { list: Diagnostic[]; version: number | null }>();
  readonly #pulled = new Map<string, Diagnostic[]>();
  readonly #results = new Map<string, string>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Bumped per file by each pull and close: an older answer says nothing. */
  readonly #asks = new Map<string, number>();

  constructor(deps: DiagnosticDeps) {
    this.#deps = deps;
  }

  /** The server pushed a file's diagnostics. */
  pushed(uri: string, list: Diagnostic[], version: number | null): void {
    this.#pushed.set(uri, { list, version });
    this.#deliver(uri);
  }

  /** A message the client sent: a file it opened, changed or saved is pulled; a closed one goes. */
  sent(message: string): void {
    const told = toldOf(message);
    if (!told) return;
    if (told.what === 'close') this.#closed(told.uri);
    else this.touched(told.uri);
  }

  /** The server learned of a change: pull the file a moment after the last one. */
  touched(uri: string): void {
    if (!this.#deps.pulls()) return;
    const had = this.#timers.get(uri);
    if (had) clearTimeout(had);
    this.#timers.set(
      uri,
      setTimeout(() => {
        this.#timers.delete(uri);
        void this.pull(uri);
      }, this.#deps.delayMs ?? 300),
    );
  }

  /** Asks the server for a file's diagnostics now. */
  async pull(uri: string): Promise<void> {
    if (!this.#deps.pulls()) return;
    const ask = (this.#asks.get(uri) ?? 0) + 1;
    this.#asks.set(uri, ask);
    const report = await this.#deps.ask(uri, this.#results.get(uri) ?? null);
    if (this.#asks.get(uri) !== ask || !report) return;
    if (report.resultId) this.#results.set(uri, report.resultId);
    // `unchanged`: what was shown stays.
    if (report.kind !== 'full') return;
    this.#pulled.set(uri, Array.isArray(report.items) ? report.items : []);
    this.#deliver(uri);
  }

  /** `workspace/diagnostic/refresh`: every file pulled so far is pulled again. */
  refresh(): void {
    for (const uri of [...this.#pulled.keys()]) this.touched(uri);
  }

  #closed(uri: string): void {
    const timer = this.#timers.get(uri);
    if (timer) clearTimeout(timer);
    this.#timers.delete(uri);
    this.#asks.set(uri, (this.#asks.get(uri) ?? 0) + 1);
    this.#results.delete(uri);
    if (this.#pulled.delete(uri)) this.#deliver(uri);
  }

  #deliver(uri: string): void {
    const pushed = this.#pushed.get(uri);
    const list = [...(pushed?.list ?? []), ...(this.#pulled.get(uri) ?? [])];
    this.#deps.deliver(uri, list, pushed?.version ?? null);
  }

  /** The server ended: nothing waits, nothing is kept. */
  clear(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#pushed.clear();
    this.#pulled.clear();
    this.#results.clear();
    for (const uri of this.#asks.keys()) this.#asks.set(uri, (this.#asks.get(uri) ?? 0) + 1);
  }
}
