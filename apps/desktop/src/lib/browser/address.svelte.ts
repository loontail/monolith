// The address field's own rules (docs/design/redesign/browser.md 2.2): which rows its list offers for
// what is typed, and what Enter and Esc do when no row took them. Pure: the field renders it, the
// design system's pick list moves the highlight, the store goes where the user asked.

import { inputKind, type SearchEngine } from './model';

/** A search engine that can be picked; `ask` is none. */
export type Engine = Exclude<SearchEngine, 'ask'>;

/** The engines that are offered, in their order. Nothing is searched for before one is picked. */
export const ENGINES: readonly { id: Engine; label: string }[] = [
  { id: 'duckduckgo', label: 'DuckDuckGo' },
  { id: 'google', label: 'Google' },
  { id: 'bing', label: 'Bing' },
];

/** A server of a project that runs on this computer. */
export interface ServerRow {
  kind: 'server';
  value: string;
  /** `localhost:5173` */
  host: string;
  project: string;
}

/** "Search with" an engine; the words go when it is picked. */
export interface EngineRow {
  kind: 'engine';
  value: string;
  engine: Engine;
  label: string;
}

/** The words, with the engine that is set. */
export interface SearchRow {
  kind: 'search';
  value: string;
  text: string;
  engine: string;
}

export type AddressRow = ServerRow | EngineRow | SearchRow;

export interface AddressContext {
  /** The tab shows no page. */
  blank: boolean;
  /** Where words go; `ask` while the user has not picked one. */
  engine: SearchEngine;
  servers: readonly { host: string; project: string }[];
}

export interface AddressRows {
  /** "Search with" over the engines. */
  searchWith: boolean;
  rows: AddressRow[];
}

const NONE: AddressRows = { searchWith: false, rows: [] };

const serverRows = (servers: AddressContext['servers'], text: string): ServerRow[] => {
  const typed = text.trim().toLowerCase();
  return servers
    .filter((s) => !typed || s.host.includes(typed) || s.project.toLowerCase().includes(typed))
    .map((s) => ({ kind: 'server', value: `server:${s.host}`, host: s.host, project: s.project }));
};

/**
 * The rows for `text`: a blank tab offers the local servers (those that match what is typed); words
 * offer the engines while none is set, else the one search; an address offers nothing else.
 */
export function addressRows(text: string, ctx: AddressContext): AddressRows {
  const kind = inputKind(text);
  if (kind === 'empty') return ctx.blank ? { searchWith: false, rows: serverRows(ctx.servers, '') } : NONE;
  if (kind === 'search') {
    if (ctx.engine === 'ask') {
      const rows = ENGINES.map((e): EngineRow => ({
        kind: 'engine',
        value: `engine:${e.id}`,
        engine: e.id,
        label: e.label,
      }));
      return { searchWith: true, rows };
    }
    const engine = ENGINES.find((e) => e.id === ctx.engine)?.label ?? '';
    return { searchWith: false, rows: [{ kind: 'search', value: 'search', text: text.trim(), engine }] };
  }
  if (kind === 'address' && ctx.blank) return { searchWith: false, rows: serverRows(ctx.servers, text) };
  return NONE;
}

/** What a key the list did not take does in the field. */
export type AddressKey = 'go' | 'first' | 'close' | 'restore' | null;

export interface KeyFacts {
  key: string;
  /** The list is on screen. */
  open: boolean;
  /** Words while no engine is set: Enter only highlights the first engine. */
  ask: boolean;
}

/**
 * Enter goes where the text says, or, for words that wait for an engine, highlights the first one
 * (nothing is sent before a choice). The first Esc closes the list; the next one puts the page's own
 * address back and leaves the field.
 */
export function addressKey(e: KeyFacts): AddressKey {
  if (e.key === 'Enter') return e.ask ? 'first' : 'go';
  if (e.key === 'Escape') return e.open ? 'close' : 'restore';
  return null;
}

/** The field's state that outlives the view (a tab that comes back has it as it was). */
export class AddressState {
  /** Esc closed the list; typing opens it again. */
  closed = $state(false);
  /** The field has the focus: what is typed in it stays whatever the page does. */
  editing = false;

  /** Something was typed: the list shows what fits. */
  typed(): void {
    this.closed = false;
  }
}
