import { describe, expect, it, vi } from 'vitest';
import { BINDABLE_ACTIONS, FIXED_ACTIONS, type BindableId } from '$lib/keys/actions';
import { chord, engineChord, type KeyLike } from '$lib/keys/chord';
import type { Chord as EngineChord, Value } from '$lib/ipc/bindings';
import { KeymapStore, type KeymapDeps, type MatchContext } from './keymap.svelte';

const press = (text: string, init: Partial<KeyLike> = {}): KeyLike => {
  const c = chord(text);
  return {
    key: '',
    code: c.code,
    ctrlKey: c.ctrl,
    shiftKey: c.shift,
    altKey: c.alt,
    metaKey: false,
    ...init,
  };
};
const NOWHERE: MatchContext = { terminal: false, modal: false, chat: false };
const TERMINAL: MatchContext = { ...NOWHERE, terminal: true };
const CHAT: MatchContext = { ...NOWHERE, chat: true };
const FILE: MatchContext = { ...NOWHERE, file: true };
const ALL = [...BINDABLE_ACTIONS, ...FIXED_ACTIONS];

function keymap(stored: Value | null = null, extra: Partial<KeymapDeps> = {}) {
  const written: Record<string, string | null>[] = [];
  const handed: EngineChord[][] = [];
  const store = new KeymapStore({
    read: async () => stored,
    write: async (value) => {
      written.push(value);
      return true;
    },
    hand: (chords) => void handed.push(chords),
    ...extra,
  });
  return { store, written, handed, last: () => handed.at(-1) ?? [] };
}

const has = (chords: readonly EngineChord[], text: string) => {
  const wanted = JSON.stringify(engineChord(chord(text)));
  return chords.some((c) => JSON.stringify(c) === wanted);
};

describe('the keymap', () => {
  it('knows every default, and the aliases', () => {
    const { store } = keymap();
    for (const a of ALL) expect(store.match(press(a.chord), a.group === 'chat' ? CHAT : FILE)).toBe(a.id);
    expect(store.match(press('Ctrl+Shift+KeyN'), NOWHERE)).toBe('newChat');
    expect(store.match(press('Ctrl+F4'), NOWHERE)).toBe('closeTab');
    expect(store.match(press('Ctrl+Shift+KeyP'), NOWHERE)).toBe('commands');
    expect(store.match(press('Ctrl+KeyM'), NOWHERE)).toBeNull();
    expect(store.match(press('Ctrl+KeyK', { metaKey: true }), NOWHERE)).toBeNull();
  });

  it('binds an action to another chord and to none, and stores the choice', async () => {
    const { store, written } = keymap();
    await store.load();
    expect(store.set('git', chord('Ctrl+KeyM'))).toEqual({ ok: true });
    expect(store.match(press('Ctrl+KeyM'), NOWHERE)).toBe('git');
    expect(store.match(press('Ctrl+Shift+KeyG'), NOWHERE)).toBeNull();
    expect(store.caps('git')).toEqual(['Ctrl', 'M']);
    expect(store.changed).toBe(true);
    expect(written.at(-1)).toEqual({ git: 'Ctrl+KeyM' });
    expect(store.set('search', null)).toEqual({ ok: true });
    expect(store.match(press('Ctrl+KeyK'), NOWHERE)).toBeNull();
    expect(store.caps('search')).toEqual([]);
    expect(store.chord('search')).toBeNull();
    expect(written.at(-1)).toEqual({ git: 'Ctrl+KeyM', search: null });
    // The default again is no choice.
    store.set('git', chord('Ctrl+Shift+KeyG'));
    expect(written.at(-1)).toEqual({ search: null });
    // The aliases stay whatever the action is bound to.
    store.set('newChat', null);
    expect(store.match(press('Ctrl+Shift+KeyN'), NOWHERE)).toBe('newChat');
  });

  it('names the action that has a chord, and lets the page move it', () => {
    const { store, written } = keymap();
    expect(store.set('git', chord('Ctrl+Backquote'))).toEqual({ conflict: 'terminal' });
    expect(store.set('card.allow', chord('Enter'))).toEqual({ conflict: 'chat.send' });
    expect(written).toEqual([]);
    expect(store.match(press('Ctrl+Backquote'), NOWHERE)).toBe('terminal');
    store.set('terminal', null);
    expect(store.set('git', chord('Ctrl+Backquote'))).toEqual({ ok: true });
    expect(store.match(press('Ctrl+Backquote'), NOWHERE)).toBe('git');
    // A default that was given up is free.
    expect(store.set('search', chord('Ctrl+Shift+KeyG'))).toEqual({ ok: true });
    expect(store.set('git', chord('Ctrl+Backquote'))).toEqual({ ok: true });
  });

  it('refuses what is reserved and what needs a modifier', () => {
    const { store } = keymap();
    const reserved = { invalid: 'reserved' };
    const needs = { invalid: 'needsModifier' };
    for (const text of [
      'Ctrl+Comma',
      'Ctrl+KeyW',
      'Ctrl+F4',
      'Ctrl+Shift+KeyN',
      'Ctrl+Shift+KeyP',
      'Ctrl+Tab',
      'Ctrl+Digit1',
      'Ctrl+KeyS',
      'Alt+F4',
      'Ctrl+KeyC',
      'Ctrl+KeyZ',
      'Ctrl+PageUp',
      'Ctrl+Shift+KeyC',
      'Ctrl+Shift+KeyV',
    ])
      for (const id of ['git', 'chat.stop'] as const)
        expect(store.set(id, chord(text)), `${id} ${text}`).toEqual(reserved);
    const escape = { ctrl: false, alt: false, shift: false, code: 'Escape' };
    expect(store.set('chat.stop', escape)).toEqual(reserved);
    expect(store.set('git', { ...escape, ctrl: true })).toEqual(reserved);
    expect(store.set('git', { ...escape, ctrl: true, code: 'Delete' })).toEqual(reserved);
    // Everywhere: Ctrl, Alt or an F key, and never a key of the chat.
    for (const text of ['KeyG', 'Shift+KeyG', 'Enter', 'Space', 'Digit1'])
      expect(store.set('git', chord(text)), text).toEqual(needs);
    for (const text of ['Ctrl+Enter', 'Ctrl+Backspace', 'Ctrl+Period', 'Alt+Space', 'Ctrl+Shift+Enter'])
      expect(store.set('git', chord(text)), text).toEqual(reserved);
    expect(store.set('git', chord('F6'))).toEqual({ ok: true });
    // In the chat only Enter may stand alone.
    for (const text of ['KeyA', 'Shift+KeyA', 'Space', 'Backspace', 'Period'])
      expect(store.set('card.allow', chord(text)), text).toEqual(needs);
    expect(store.set('chat.send', chord('Ctrl+Shift+Enter'))).toEqual({ ok: true });
    expect(store.set('chat.newLine', chord('Enter'))).toEqual({ ok: true });
  });

  it('never takes Copy and Paste from a terminal, also when they were stored', async () => {
    const { store } = keymap({ browser: 'Ctrl+Shift+KeyV', git: 'Ctrl+Shift+KeyC' });
    await store.load();
    for (const text of ['KeyV', 'KeyC'].flatMap((code) => [`Ctrl+${code}`, `Ctrl+Shift+${code}`]))
      for (const context of [TERMINAL, NOWHERE, CHAT])
        expect(store.match(press(text), context), text).toBeNull();
    expect(store.match(press('Ctrl+Shift+KeyB'), TERMINAL)).toBe('browser');
    expect(store.match(press('Ctrl+Shift+KeyG'), TERMINAL)).toBe('git');
  });

  it('goes back to the defaults, and Undo takes the choices back', async () => {
    const { store, written, last } = keymap({ git: 'Ctrl+KeyM', search: null });
    await store.load();
    expect(store.match(press('Ctrl+KeyM'), NOWHERE)).toBe('git');
    const before = store.overrides;
    expect(await store.reset()).toBe(true);
    expect(store.changed).toBe(false);
    expect(store.match(press('Ctrl+KeyK'), NOWHERE)).toBe('search');
    expect(written.at(-1)).toEqual({});
    expect(has(last(), 'Ctrl+KeyM')).toBe(false);
    await store.put(before);
    expect(store.match(press('Ctrl+KeyM'), NOWHERE)).toBe('git');
    expect(written.at(-1)).toEqual({ git: 'Ctrl+KeyM', search: null });
  });

  it('gives an action the keys of another one, which has none then', async () => {
    const { store, written, last } = keymap();
    await store.load();
    expect(store.set('search', chord('Ctrl+Backquote'))).toEqual({ conflict: 'terminal' });
    expect(store.replace('search', chord('Ctrl+Backquote'))).toBe(true);
    expect(store.caps('search')).toEqual(['Ctrl', '`']);
    expect(store.caps('terminal')).toEqual([]);
    expect(written.at(-1)).toEqual({ search: 'Ctrl+Backquote', terminal: null });
    expect(has(last(), 'Ctrl+KeyK')).toBe(false);
    // Its own default again is no choice, the other one stays without.
    expect(store.replace('search', chord('Ctrl+KeyK'))).toBe(true);
    expect(store.overrides).toEqual({ terminal: null });
    // Nothing may have what is kept.
    expect(store.replace('search', chord('Ctrl+KeyC'))).toBe(false);
    expect(store.replace('search', chord('KeyQ'))).toBe(false);
    expect(store.overrides).toEqual({ terminal: null });
  });

  it('goes back to what it was when the choice could not be stored', async () => {
    let ok = false;
    const { store, last } = keymap({ git: 'Ctrl+Alt+KeyG' }, { write: async () => ok });
    await store.load();
    expect(await store.put({ search: 'Ctrl+Alt+KeyS' })).toBe(false);
    expect(store.overrides).toEqual({ git: 'Ctrl+Alt+KeyG' });
    expect(has(last(), 'Ctrl+Alt+KeyG')).toBe(true);
    expect(has(last(), 'Ctrl+Alt+KeyS')).toBe(false);
    // A later choice stays.
    const first = store.put({ search: 'Ctrl+Alt+KeyS' });
    ok = true;
    const second = store.put({});
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(store.overrides).toEqual({});
  });

  it('reads only choices that may be made', async () => {
    const { store } = keymap({
      git: 'Ctrl+KeyC',
      browser: 'nonsense',
      terminal: 7,
      search: 'Ctrl+KeyM',
      findFile: 'Ctrl+KeyM',
      nextNeedsYou: 'Ctrl+Enter',
      'chat.send': 'Enter',
      unknown: 'Ctrl+KeyU',
      closeTab: 'Ctrl+KeyU',
    });
    await store.load();
    const now = (id: BindableId) => store.caps(id).join(' ');
    expect(now('git')).toBe('Ctrl Shift G');
    expect(now('browser')).toBe('Ctrl Shift B');
    expect(now('terminal')).toBe('Ctrl `');
    expect(now('search')).toBe('Ctrl M');
    // Two on one chord: the second one keeps its own.
    expect(now('findFile')).toBe('Ctrl P');
    expect(now('nextNeedsYou')).toBe('Ctrl J');
    expect(store.match(press('Ctrl+KeyU'), NOWHERE)).toBeNull();
    for (const junk of [null, 7, 'x', [], [1]]) {
      const other = keymap(junk);
      await other.store.load();
      expect(other.store.changed).toBe(false);
    }
    // A chord another action's default has: that one keeps it.
    const taken = keymap({ browser: 'Ctrl+KeyN' });
    await taken.store.load();
    expect(taken.store.match(press('Ctrl+KeyN'), NOWHERE)).toBe('newChat');
    expect(taken.store.caps('browser')).toEqual(['Ctrl', 'Shift', 'B']);
    // Swapped ones stay swapped.
    const swapped = keymap({ newChat: 'Ctrl+KeyK', search: 'Ctrl+KeyN' });
    await swapped.store.load();
    expect(swapped.store.match(press('Ctrl+KeyN'), NOWHERE)).toBe('search');
    expect(swapped.store.match(press('Ctrl+KeyK'), NOWHERE)).toBe('newChat');
  });

  it('works without its setting or the layout’s names', async () => {
    const { store, handed } = keymap(null, {
      read: () => Promise.reject(new Error('no core')),
      labels: () => Promise.reject(new Error('no keyboard')),
    });
    await store.load();
    expect(store.match(press('Ctrl+KeyK'), NOWHERE)).toBe('search');
    expect(handed).toHaveLength(1);
    const named = keymap(null, { labels: async () => new Map([['KeyK', 'q']]) });
    await named.store.load();
    expect(named.store.caps('search')).toEqual(['Ctrl', 'Q']);
    expect(named.store.match(press('Ctrl+KeyK', { key: 'q' }), NOWHERE)).toBe('search');
  });

  it('keeps a choice that could not be stored for this run', async () => {
    const write = vi.fn(async () => false);
    const { store } = keymap(null, { write });
    await store.load();
    store.set('git', chord('Ctrl+KeyM'));
    expect(write).toHaveBeenCalledOnce();
    expect(store.match(press('Ctrl+KeyM'), NOWHERE)).toBe('git');
  });
});

describe('where keys act', () => {
  it('AltGr types: it is never Ctrl+Alt', () => {
    const { store } = keymap();
    const altGr = { getModifierState: (key: string) => key === 'AltGraph' };
    expect(store.match(press('Ctrl+Alt+KeyB'), NOWHERE)).toBe('rightSide');
    expect(store.match(press('Ctrl+Alt+KeyB', altGr), NOWHERE)).toBeNull();
  });

  it('a focused terminal keeps everything but Ctrl+Shift chords, Ctrl+Backquote and the tab switchers', () => {
    const { store } = keymap();
    const inside = new Set([
      'terminal',
      'git',
      'browser',
      'commands',
      'findInFiles',
      'replaceInFiles',
      'filesPanel',
      'problems',
      'reopenTab',
      'nextRecent',
      'prevRecent',
      'nextTab',
      'prevTab',
      'goToSymbol',
    ]);
    for (const a of ALL)
      expect(store.match(press(a.chord), { ...TERMINAL, chat: true, file: true }), a.id).toBe(
        inside.has(a.id) ? a.id : null,
      );
    expect(store.match(press('Ctrl+Shift+KeyN'), TERMINAL)).toBe('newChat');
    // The rule is the chord's, whatever it is bound to.
    store.set('terminal', chord('Ctrl+KeyM'));
    expect(store.match(press('Ctrl+KeyM'), TERMINAL)).toBeNull();
    store.set('search', chord('Ctrl+Shift+KeyU'));
    expect(store.match(press('Ctrl+Shift+KeyU'), TERMINAL)).toBe('search');
    store.set('git', chord('Ctrl+Backquote'));
    expect(store.match(press('Ctrl+Backquote'), TERMINAL)).toBe('git');
  });

  it('nothing acts behind a modal dialog; over Search only Search does', () => {
    const { store } = keymap();
    for (const a of ALL) {
      expect(store.match(press(a.chord), { ...CHAT, file: true, modal: true }), a.id).toBeNull();
      const own = a.id === 'search' || a.id === 'commands';
      expect(store.match(press(a.chord), { ...CHAT, file: true, modal: 'search' }), a.id).toBe(
        own ? a.id : null,
      );
    }
  });

  it('the chat’s keys act only in the chat', () => {
    const { store } = keymap();
    for (const a of BINDABLE_ACTIONS.filter((x) => x.group === 'chat'))
      expect(store.match(press(a.chord), NOWHERE), a.id).toBeNull();
    expect(store.match(press('Enter', { code: 'NumpadEnter' }), CHAT)).toBe('chat.send');
  });

  it('a file’s keys act only while a file’s tab is on screen', () => {
    const { store } = keymap();
    const own = FIXED_ACTIONS.filter((a) => a.file);
    expect(own.map((a) => a.id)).toEqual([
      'save',
      'modePreview',
      'modeEdit',
      'modeDiff',
      'modeBlame',
      'modeHistory',
      'jumpBack',
      'jumpForward',
      'goToLine',
      'goToSymbol',
    ]);
    for (const a of own) {
      expect(store.match(press(a.chord), NOWHERE), a.id).toBeNull();
      expect(store.match(press(a.chord), FILE), a.id).toBe(a.id);
    }
  });

  it('nothing acts while the Keyboard page records', () => {
    const { store } = keymap();
    store.recording = true;
    expect(store.match(press('Ctrl+KeyK'), NOWHERE)).toBeNull();
    store.recording = false;
    expect(store.match(press('Ctrl+KeyK'), NOWHERE)).toBe('search');
  });
});

describe('the chords a page hands over', () => {
  it('are told at the start and follow every change', async () => {
    const { store, handed, last } = keymap();
    await store.load();
    expect(handed).toHaveLength(1);
    for (const a of ALL.filter((x) => x.group !== 'chat' && !('file' in x && x.file)))
      for (const key of [a.chord, ...(a.aliases ?? [])]) expect(has(last(), key), key).toBe(true);
    // A page keeps a file's keys: no file is on screen then.
    for (const a of FIXED_ACTIONS.filter((x) => x.file)) expect(has(last(), a.chord), a.chord).toBe(false);
    store.set('nextNeedsYou', chord('Ctrl+KeyM'));
    expect(handed).toHaveLength(2);
    expect(has(last(), 'Ctrl+KeyM')).toBe(true);
    expect(has(last(), 'Ctrl+KeyJ')).toBe(false);
    store.set('nextNeedsYou', null);
    expect(has(last(), 'Ctrl+KeyM')).toBe(false);
    expect(new Set(last().map((c) => JSON.stringify(c))).size).toBe(last().length);
    expect(last().length).toBeLessThanOrEqual(64);
  });

  it('a key that came from a page is never one of the chat’s, whatever it is bound to', async () => {
    const pages = new WeakSet<object>();
    const { store } = keymap({ 'card.allow': 'Alt+KeyM' }, { fromPage: (e) => pages.has(e) });
    await store.load();
    const allow = press('Alt+KeyM');
    const stop = press('Ctrl+Period');
    const browserKey = press('Ctrl+Shift+KeyB');
    for (const e of [allow, stop, browserKey]) pages.add(e);
    expect([allow, stop].map((e) => store.match(e, CHAT))).toEqual([null, null]);
    expect([press('Alt+KeyM'), press('Ctrl+Period')].map((e) => store.match(e, CHAT))).toEqual([
      'card.allow',
      'chat.stop',
    ]);
    // The app's own keys stay the app's.
    expect(store.match(browserKey, NOWHERE)).toBe('browser');
  });

  it('are never the chat’s, whatever those are bound to', async () => {
    const { store, last } = keymap({
      'chat.send': 'Ctrl+KeyM',
      'card.allow': 'Alt+KeyM',
      'chat.stop': 'F6',
    });
    await store.load();
    expect(store.match(press('Ctrl+KeyM'), CHAT)).toBe('chat.send');
    const keys = last();
    // Ctrl+Shift+M is Problems', a fixed chord; the chat's Ctrl+M and Alt+M are in none.
    expect(keys.some((c) => (c.key === 0x4d && !c.shift) || c.key === 0x75)).toBe(false);
    // Enter, Backspace, Escape, Delete, Space, Period: in no chord.
    for (const key of [0x0d, 0x08, 0x1b, 0x2e, 0x20, 0xbe])
      expect(
        keys.some((c) => c.key === key),
        String(key),
      ).toBe(false);
    for (const c of keys) expect(c.ctrl || c.alt || (c.key >= 0x70 && c.key <= 0x7b)).toBe(true);
  });
});
