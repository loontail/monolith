// The keys (docs/design/redesign/shell.md 2.14, 5.4): the user's own chords over the defaults of
// keys/actions.ts, what a key press does, and the caps that tooltips, Search and the side bar
// show. Chosen chords are the setting `ui.keymap` (action id to chord, null: none). Physical
// keys, so every layout works; AltGr types and never counts as Ctrl+Alt.

import {
  BINDABLE_ACTIONS,
  FIXED_ACTIONS,
  KEPT_CHORDS,
  type ActionId,
  type BindableAction,
  type BindableId,
  type FixedAction,
} from '$lib/keys/actions';
import {
  bindableKey,
  capsOf,
  chord,
  chordOf,
  engineChord,
  formatChord,
  isFunctionKey,
  isTerminalChord,
  pageMayHand,
  parseChord,
  type Chord,
  type KeyLike,
} from '$lib/keys/chord';
import type { Chord as EngineChord, Value } from '$lib/ipc/bindings';

export interface KeymapDeps {
  /** The stored setting `ui.keymap`. */
  read(): Promise<Value | null>;
  /** Stores it; false when it could not (the settings store says why). */
  write(value: Record<string, string | null>): Promise<boolean>;
  /** The browser's engine hands these chords over (`browser_set_chords`). */
  hand(chords: EngineChord[]): void;
  /** The names of the keys in the user's layout, when the system says. */
  labels?(): Promise<ReadonlyMap<string, string> | null>;
  /** The key came from a page of the browser pane: never one of the chat's (browser.md 2.12). */
  fromPage?(e: KeyLike): boolean;
}

export interface MatchContext {
  /** A terminal has the focus. */
  terminal: boolean;
  /** A modal dialog is open; `search`: it is Search, which its own chords may close. */
  modal: boolean | 'search';
  /** The focus is in the column of the chat on screen, and the key did not come from a page. */
  chat: boolean;
  /** A file's tab is on screen. */
  file?: boolean;
}

export type SetResult = { ok: true } | { conflict: BindableId } | { invalid: 'needsModifier' | 'reserved' };

type Overrides = Readonly<Partial<Record<BindableId, string | null>>>;

const BY_ID: ReadonlyMap<string, BindableAction> = new Map(BINDABLE_ACTIONS.map((a) => [a.id, a]));
const FIXED: ReadonlyMap<string, FixedAction> = new Map(FIXED_ACTIONS.map((a) => [a.id, a]));

/** The chords that are never bound: the fixed ones, the aliases, the system's and text editing's. */
const RESERVED: ReadonlySet<string> = new Set([
  ...KEPT_CHORDS,
  ...FIXED_ACTIONS.flatMap((a) => [a.chord, ...(a.aliases ?? [])]),
  ...BINDABLE_ACTIONS.flatMap((a) => a.aliases ?? []),
]);

/** Why `c` cannot be bound to an action of `group`; null: it can. */
function problem(c: Chord, group: BindableAction['group']): 'needsModifier' | 'reserved' | null {
  if (!bindableKey(c.code) || RESERVED.has(formatChord(c))) return 'reserved';
  const modified = c.ctrl || c.alt || isFunctionKey(c.code);
  if (group === 'everywhere') {
    if (!modified) return 'needsModifier';
    // Keys of the chat: in a page or a field they must never do anything else.
    return pageMayHand(c) ? null : 'reserved';
  }
  // In the composer a bare key types; only Enter may stand alone there.
  return modified || c.code === 'Enter' ? null : 'needsModifier';
}

export class KeymapStore {
  /** The Keyboard page records a chord: nothing else acts on keys. */
  recording = $state(false);
  #overrides = $state.raw<Overrides>({});
  #labels = $state.raw<ReadonlyMap<string, string> | undefined>(undefined);
  readonly #deps: KeymapDeps;

  constructor(deps: KeymapDeps) {
    this.#deps = deps;
  }

  /** Chord text to action: the bound ones, then the fixed ones and the aliases. */
  readonly #bound = $derived.by(() => {
    // Built anew on every change, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const map = new Map<string, ActionId>();
    for (const action of BINDABLE_ACTIONS) {
      const key = this.#keyOf(action);
      if (key !== null && !map.has(key)) map.set(key, action.id);
    }
    for (const action of [...FIXED_ACTIONS, ...BINDABLE_ACTIONS])
      for (const key of [...(action.group === null ? [action.chord] : []), ...(action.aliases ?? [])])
        map.set(key, action.id);
    return map;
  });

  #keyOf(action: BindableAction): string | null {
    const own = this.#overrides[action.id];
    return own === undefined ? action.chord : own;
  }

  /** Reads the stored chords and the layout's key names, and tells the browser's engine. */
  async load(): Promise<void> {
    const [stored, labels] = await Promise.all([
      this.#deps.read().catch(() => null),
      this.#deps.labels?.().catch(() => null) ?? null,
    ]);
    if (labels) this.#labels = labels;
    this.#overrides = this.#readable(stored);
    this.#deps.hand(this.engineChords());
  }

  /** The stored chords that may be bound; what is not one, or is taken, keeps its default. */
  #readable(stored: unknown): Overrides {
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const out: Partial<Record<BindableId, string | null>> = {};
    for (const [id, value] of Object.entries(stored)) {
      const action = BY_ID.get(id);
      if (!action) continue;
      const parsed = typeof value === 'string' ? parseChord(value) : null;
      if (value === null) out[action.id] = null;
      else if (parsed && problem(parsed, action.group) === null) out[action.id] = formatChord(parsed);
    }
    // Two actions on one chord: the later one in the page's order keeps its default, or none
    // when that is the chord both would have.
    const taken: string[] = [];
    for (const action of BINDABLE_ACTIONS) {
      const own = out[action.id];
      let key = own === undefined ? action.chord : own;
      if (key !== null && taken.includes(key)) {
        key = own === undefined || taken.includes(action.chord) ? null : action.chord;
        if (key === null) out[action.id] = null;
        else Reflect.deleteProperty(out, action.id);
      }
      if (key !== null) taken.push(key);
    }
    return out;
  }

  /** The action of a key press, or null. */
  match(e: KeyLike, ctx: MatchContext): ActionId | null {
    if (this.recording) return null;
    const pressed = chordOf(e);
    if (!pressed) return null;
    const id = this.#bound.get(formatChord(pressed));
    if (id === undefined) return null;
    if (ctx.modal === true) return null;
    if (ctx.modal === 'search' && id !== 'search' && id !== 'commands') return null;
    if (ctx.terminal && !isTerminalChord(pressed)) return null;
    if (FIXED.get(id)?.file && !ctx.file) return null;
    if (BY_ID.get(id)?.group !== 'chat') return id;
    return ctx.chat && this.#deps.fromPage?.(e) !== true ? id : null;
  }

  /** The chord an action is bound to now; null: none. */
  chord(id: ActionId): Chord | null {
    const action = BY_ID.get(id);
    const key = action ? this.#keyOf(action) : (FIXED.get(id)?.chord ?? null);
    return key === null ? null : parseChord(key);
  }

  /** The caps to show for an action (an empty list: it has no chord). */
  caps(id: ActionId): string[] {
    const bound = this.chord(id);
    return bound ? this.chordCaps(bound) : [];
  }

  /** The caps of any chord (one that was pressed), with the user's letters. */
  chordCaps(pressed: Chord): string[] {
    return capsOf(pressed, this.#labels);
  }

  /** Something is bound differently than it came. */
  get changed(): boolean {
    return Object.keys(this.#overrides).length > 0;
  }

  /** The chords the user changed (what `put` takes back). */
  get overrides(): Overrides {
    return this.#overrides;
  }

  /** Binds an action to a chord, or to none. Refused when another has it or nothing may. */
  set(id: BindableId, next: Chord | null): SetResult {
    const action = BY_ID.get(id);
    if (!action) return { invalid: 'reserved' };
    if (next) {
      const why = problem(next, action.group);
      if (why) return { invalid: why };
      const key = formatChord(next);
      const other = BINDABLE_ACTIONS.find((a) => a.id !== id && this.#keyOf(a) === key);
      if (other) return { conflict: other.id };
    }
    void this.put(this.#with(action, next ? formatChord(next) : null));
    return { ok: true };
  }

  /** Binds an action to a chord another has; that one has none then. False where nothing may have it. */
  replace(id: BindableId, next: Chord): boolean {
    const action = BY_ID.get(id);
    if (!action || problem(next, action.group)) return false;
    const key = formatChord(next);
    const other = BINDABLE_ACTIONS.find((a) => a.id !== id && this.#keyOf(a) === key);
    const others = other ? this.#with(other, null) : this.#overrides;
    void this.put(this.#with(action, key, others));
    return true;
  }

  /** The choices with this action's own. */
  #with(action: BindableAction, key: string | null, of: Overrides = this.#overrides): Overrides {
    const others = Object.fromEntries(Object.entries(of).filter(([id]) => id !== action.id));
    // Its own default again is no choice.
    return key === action.chord ? others : { ...others, [action.id]: key };
  }

  /** The defaults again; false when they could not be stored. */
  reset(): Promise<boolean> {
    return this.put({});
  }

  /**
   * Takes these choices (Undo of a reset), stores them and tells the browser's engine. What could not
   * be stored goes back, unless the user chose again meanwhile. False when they were not stored.
   */
  async put(overrides: Overrides): Promise<boolean> {
    const next = this.#readable(overrides);
    this.#overrides = next;
    this.#deps.hand(this.engineChords());
    if (await this.#deps.write({ ...next })) return true;
    const stored = await this.#deps.read().catch(() => null);
    if (this.#overrides !== next) return false;
    this.#overrides = this.#readable(stored);
    this.#deps.hand(this.engineChords());
    return false;
  }

  /**
   * The chords a page hands to the app: those of the actions that act everywhere, the fixed
   * ones and the aliases. Never the chat's, whatever they are bound to (browser.md 6.4).
   */
  engineChords(): EngineChord[] {
    const keys = [
      ...BINDABLE_ACTIONS.filter((a) => a.group === 'everywhere').flatMap((a) => [
        this.#keyOf(a),
        ...(a.aliases ?? []),
      ]),
      ...FIXED_ACTIONS.filter((a) => !a.file).flatMap((a) => [a.chord, ...(a.aliases ?? [])]),
    ];
    return keys
      .filter((key, i): key is string => key !== null && keys.indexOf(key) === i)
      .map((key) => engineChord(chord(key)))
      .filter((c) => c !== null);
  }
}

/** The layout's key names from the system, where it offers them (the Keyboard Map API). */
export async function layoutLabels(): Promise<ReadonlyMap<string, string> | null> {
  interface KeyboardApi {
    getLayoutMap?(): Promise<ReadonlyMap<string, string>>;
  }
  const keyboard = (globalThis.navigator as { keyboard?: KeyboardApi } | undefined)?.keyboard;
  return (await keyboard?.getLayoutMap?.()) ?? null;
}
