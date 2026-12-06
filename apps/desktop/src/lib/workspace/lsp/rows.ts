// The rows of Settings, Editor and terminal, Languages:
// what a row shows of its language, from what the manager reports, an install that runs, what
// failed last and how the running servers are. Pure; rows.test.ts has every state.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { languageName, sizeLabel } from '$lib/lsp/languages';
import type { Found, LspLanguage, LspNeed, LspOverview, LspProgress } from '$lib/lsp/port';

type Translate = (key: MessageKey, params?: Params) => string;

/** How a language's servers are that should run and do not. */
export type LanguageHealth =
  | { readonly kind: 'crashed'; readonly crashes: number }
  | { readonly kind: 'failed'; readonly reason: string }
  /** Its files are not as they were installed. */
  | { readonly kind: 'tampered' };

/** What the rows are made of besides the manager's report. */
export interface RowFacts {
  /** By server. */
  readonly progress: Readonly<Record<string, LspProgress>>;
  /** By language. */
  readonly failures: Readonly<Record<string, { what: 'install' | 'switch' | 'remove'; reason: string }>>;
  readonly switching: Readonly<Record<string, boolean>>;
  readonly health: (language: string) => LanguageHealth | null;
}

export type RowButton =
  /** Opens the dialog that says what it brings. */
  'install' | 'update' | 'tryAgain' | 'remove' | 'howTo' | 'restart';

export interface LanguageRow {
  readonly id: string;
  readonly name: string;
  readonly detail: { readonly text: string; readonly tone: 'muted' | 'attention' | 'error' } | null;
  /** An install that runs. */
  readonly progress: LspProgress | null;
  readonly button: RowButton | null;
  /** Null: there is nothing to switch. */
  readonly on: boolean | null;
  readonly view: LspLanguage;
}

/** The languages the design draws, in its order; the others follow by name. */
const DRAWN = ['rust', 'typescript', 'svelte', 'python', 'go'];

const PROGRAMS: Readonly<Record<string, string>> = { go: 'Go', java: 'Java', node: 'Node.js' };

/** The languages with a server first, then in the design's order, then by name. */
export function languageOrder(overview: LspOverview): string[] {
  const place = (id: string) => (DRAWN.includes(id) ? DRAWN.indexOf(id) : DRAWN.length);
  return [...overview.languages]
    .sort(
      (a, b) =>
        Number(a.state === 'notInstalled') - Number(b.state === 'notInstalled') ||
        place(a.id) - place(b.id) ||
        languageName(a.id).localeCompare(languageName(b.id)),
    )
    .map((l) => l.id);
}

/** "Go", "Go 1.27 or newer". */
function needText(t: Translate, need: LspNeed): string {
  const program = PROGRAMS[need.program] ?? need.program;
  if (need.min === '0') return t('settings.editor.needs', { program });
  const version = need.min.replace(/(\.0)+$/u, '');
  return t('settings.editor.needsVersion', { program, version });
}

/** "Found: rust-analyzer from rustup". */
function foundText(t: Translate, name: string, found: Found): string {
  const from: Readonly<Record<Found['via'], () => string>> = {
    rustup: () => 'rustup',
    path: () => 'PATH',
    npmGlobal: () => 'npm',
    folder: () => found.path.replace(/[\\/][^\\/]*$/u, ''),
  };
  return t('settings.editor.found', { name, from: from[found.via]() });
}

/** What stands under the name, and the button beside it, when nothing is being installed. */
function say(
  t: Translate,
  view: LspLanguage,
  on: boolean,
  sharedOff: boolean,
  facts: RowFacts,
): { detail: LanguageRow['detail']; button: RowButton | null } {
  const there = view.state !== 'notInstalled';
  const failure = facts.failures[view.id];
  if (failure) {
    const said: Readonly<Record<typeof failure.what, MessageKey>> = {
      install: 'settings.editor.notInstalled',
      switch: 'settings.state.notSaved',
      remove: 'settings.editor.notRemoved',
    };
    const text = t(said[failure.what], { reason: failure.reason });
    const again: Readonly<Record<typeof failure.what, RowButton | null>> = {
      install: 'tryAgain',
      switch: null,
      remove: 'remove',
    };
    return { detail: { text, tone: 'error' }, button: again[failure.what] };
  }
  if (view.needs) {
    // A Node.js is brought by an install; the others are the user's to install.
    const button = view.needs.program === 'node' ? 'install' : 'howTo';
    return { detail: { text: needText(t, view.needs), tone: 'muted' }, button };
  }
  const health = on ? facts.health(view.id) : null;
  if (health?.kind === 'tampered')
    return {
      detail: { text: t('settings.editor.changed', { name: view.name }), tone: 'attention' },
      button: 'install',
    };
  if (health) {
    const text =
      health.kind === 'failed'
        ? health.reason
        : t(health.crashes === 1 ? 'settings.editor.crashedOnce' : 'settings.editor.crashed', {
            count: health.crashes,
          });
    return { detail: { text, tone: 'error' }, button: 'restart' };
  }
  // What several languages share goes when none of them uses it; one nobody uses is not updated.
  if (view.state === 'installed' && !on && sharedOff)
    return { detail: { text: sizeLabel(view.sizeOnDisk), tone: 'muted' }, button: 'remove' };
  if (view.available)
    return {
      detail: { text: t('settings.editor.available', { version: view.available }), tone: 'muted' },
      button: 'update',
    };
  if (view.state === 'found' && view.found)
    return { detail: { text: foundText(t, view.name, view.found), tone: 'muted' }, button: null };
  return { detail: null, button: there ? null : 'install' };
}

/** The rows, in `order`; a language that is not in it comes last. */
export function languageRows(
  t: Translate,
  overview: LspOverview,
  order: readonly string[],
  facts: RowFacts,
): LanguageRow[] {
  const isOn = (l: LspLanguage) => facts.switching[l.id] ?? l.on;
  const offServers = new Set(overview.languages.map((l) => l.server));
  for (const l of overview.languages) if (isOn(l)) offServers.delete(l.server);
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...overview.languages]
    .sort((a, b) => place(a.id) - place(b.id))
    .map((view) => {
      const id = view.id;
      const base = { id, name: languageName(id), view };
      const running: LspProgress | null =
        facts.progress[view.server] ??
        (view.installing ? { phase: 'installing', received: 0, total: 0 } : null);
      if (running) return { ...base, detail: null, progress: running, button: null, on: null };
      const on = isOn(view);
      const { detail, button } = say(t, view, on, offServers.has(view.server), facts);
      return { ...base, detail, button, progress: null, on: view.state === 'notInstalled' ? null : on };
    });
}

/** The languages an install would bring, the one that was asked for first. */
export function broughtWith(overview: LspOverview, id: string): string[] {
  const server = overview.languages.find((l) => l.id === id)?.server;
  const all = overview.languages.filter((l) => l.server === server).map((l) => l.id);
  return [id, ...all.filter((l) => l !== id)].map(languageName);
}
