// The Problems list: what the language servers published, per file, for the bottom
// panel and the editor's counts. Diagnostics are data (hard constraint 11): they are shown, opened at their
// line on a click, or put into a chat's draft by "Add to chat" (a draft; nothing is sent,
// hard constraint 4). This module stays light (no CodeMirror, no lsp-client): the panel is in the main chunk.

import { SvelteMap } from 'svelte/reactivity';
import type { TabTarget } from '$lib/layout/strip';
import type { Diagnostic } from './protocol';
import { fileUri, uriKey, uriPath, within } from './uri';

export type Severity = 1 | 2 | 3 | 4;

export interface ProblemItem {
  severity: Severity;
  message: string;
  source: string | null;
  code: string | null;
  /** 1-based, at the time the server published. */
  line: number;
  col: number;
}

/** The server that published, as the panel names it and opens its files. */
export interface ProblemSource {
  /** One running server (launch fingerprint and folder). */
  key: string;
  name: string;
  projectId: string;
  /** The folder the server runs in (paths show relative to it). */
  folder: string;
  /** The URI's file in the folder's roots (the guard), or null outside them. */
  resolve(uri: string): Promise<TabTarget | null>;
}

export interface ProblemFile {
  id: string;
  uri: string;
  source: ProblemSource;
  /** "src\main.rs" (relative to the server's folder when inside it). */
  display: string;
  name: string;
  items: ProblemItem[];
  /** What the server sent, for code actions (quick fixes need the original diagnostics). */
  raw: Diagnostic[];
}

/** At most this many diagnostics per file are listed. */
export const MAX_PER_FILE = 500;

function severity(n: number | undefined): Severity {
  return n === 2 || n === 3 || n === 4 ? n : 1;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function itemOf(d: Diagnostic): ProblemItem {
  return {
    severity: severity(d.severity),
    message: clip(String(d.message ?? ''), 2000),
    source: typeof d.source === 'string' ? clip(d.source, 80) : null,
    code: d.code === undefined || d.code === null ? null : clip(String(d.code), 80),
    line: (d.range?.start?.line ?? 0) + 1,
    col: (d.range?.start?.character ?? 0) + 1,
  };
}

export function displayOf(uri: string, folder: string): string {
  const path = uriPath(uri) ?? uri;
  if (folder && within(folder, path) && path.length > folder.length)
    return path.slice(folder.replace(/[\\/]+$/u, '').length + 1);
  return path;
}

export class ProblemsStore {
  readonly files = new SvelteMap<string, ProblemFile>();

  /** A server's `publishDiagnostics` for one file (an empty list clears it). */
  publish(source: ProblemSource, uri: string, diagnostics: readonly Diagnostic[]): void {
    const id = `${source.key}|${uriKey(uri)}`;
    if (diagnostics.length === 0) {
      this.files.delete(id);
      return;
    }
    const raw = diagnostics.slice(0, MAX_PER_FILE);
    const items = raw.map(itemOf).sort((a, b) => a.line - b.line || a.col - b.col || a.severity - b.severity);
    const display = displayOf(uri, source.folder);
    const name = display.split(/[\\/]/u).pop() ?? display;
    this.files.set(id, { id, uri, source, display, name, items, raw });
  }

  /** A server stopped: its diagnostics go. */
  clear(sourceKey: string): void {
    for (const [id, f] of this.files) if (f.source.key === sourceKey) this.files.delete(id);
  }

  /** The original diagnostics for a file (code actions). */
  raw(uri: string): Diagnostic[] {
    const key = uriKey(uri);
    const out: Diagnostic[] = [];
    for (const f of this.files.values()) if (uriKey(f.uri) === key) out.push(...f.raw);
    return out;
  }

  /** A project's files with problems: errors first, then by path. */
  forProject(projectId: string): ProblemFile[] {
    const worst = (f: ProblemFile) => Math.min(...f.items.map((i) => i.severity));
    return [...this.files.values()]
      .filter((f) => f.source.projectId === projectId)
      .sort((a, b) => worst(a) - worst(b) || a.display.localeCompare(b.display));
  }

  /** What the servers say of one file, by its absolute path. */
  inFile(path: string): { errors: number; warnings: number } {
    let errors = 0;
    let warnings = 0;
    if (this.files.size === 0) return { errors, warnings };
    const key = uriKey(fileUri(path));
    for (const f of this.files.values()) {
      if (uriKey(f.uri) !== key) continue;
      for (const i of f.items) {
        if (i.severity === 1) errors++;
        else if (i.severity === 2) warnings++;
      }
    }
    return { errors, warnings };
  }

  counts(projectId: string): { errors: number; warnings: number; others: number } {
    let errors = 0;
    let warnings = 0;
    let others = 0;
    for (const f of this.files.values()) {
      if (f.source.projectId !== projectId) continue;
      for (const i of f.items) {
        if (i.severity === 1) errors++;
        else if (i.severity === 2) warnings++;
        else others++;
      }
    }
    return { errors, warnings, others };
  }
}

export const problems = new ProblemsStore();
