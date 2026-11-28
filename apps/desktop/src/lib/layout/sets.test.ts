import { describe, expect, it } from 'vitest';
import {
  allTabs,
  chatBefore,
  closeNewSet,
  dropChatSet,
  emptySets,
  everySet,
  leaveChatSet,
  MAX_STORED_SETS,
  newClosable,
  restoreSets,
  setOf,
  showChatSet,
  showNewSet,
  startChatSet,
  storableSets,
  strangersOfSets,
  withShown,
  type TabSets,
} from './sets';
import {
  CHAT_TAB,
  closeTabs,
  docId,
  gitId,
  INBOX_TAB,
  neighbour,
  NEW_TAB,
  openTab,
  showTemp,
  tabsOf,
  targetId,
  type TabRef,
} from './strip';

const P = 'p1';
const file = (path: string, project = P): TabRef => {
  const target = { scope: { kind: 'project' as const, id: project }, base: `C:\\src\\${project}`, path };
  return { id: targetId('file', target), kind: 'file', title: path, projectId: project, target };
};
const git = (project: string): TabRef => ({ id: gitId(project), kind: 'git', title: '', projectId: project });
const web = (n: number): TabRef => ({ id: `browser:${n}`, kind: 'browser', title: '', projectId: null });
const doc = (chatId: string): TabRef => ({
  id: docId(chatId, 'plan'),
  kind: 'doc',
  title: 'Plan',
  projectId: P,
  chatId,
});
const keep = { keep: true };

/** The tabs on screen by short names: the kind for tabs without a title. */
const names = (sets: TabSets) => tabsOf(sets.shown).map((t) => t.title || t.kind);
/** Opens tabs in the set on screen. */
const opened = (sets: TabSets, ...tabs: TabRef[]): TabSets =>
  withShown(
    sets,
    tabs.reduce((s, t) => openTab(s, t, keep), sets.shown),
  );
/** What the model promises about all sets. */
function sound(sets: TabSets): TabSets {
  const keys = [sets.shown, ...sets.parked].map((s) => s.chatId);
  expect(new Set(keys).size, 'one set per chat, and one of New chat').toBe(keys.length);
  for (const s of sets.parked) expect(s.temp, 'Inbox shows only over the set on screen').toBeNull();
  return sets;
}

describe('every chat has its own tabs', () => {
  it('a chat opened shows only its own tabs; going back brings them as they were left', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'), git(P));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'git']);
    sets = sound(showChatSet(sets, 'm2'));
    expect(names(sets)).toEqual(['chat']);
    expect(sets.shown.chatId).toBe('m2');
    sets = opened(sets, file('b.rs'));
    sets = sound(showChatSet(sets, 'm1'));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'git']);
    // The user asked for the chat: its tab is on screen, the others wait by recency.
    expect(sets.shown.active).toBe(CHAT_TAB);
    expect(neighbour(sets.shown, 1, 'recent')).toBe(gitId(P));
    expect(names(sound(showChatSet(sets, 'm2')))).toEqual(['chat', 'b.rs']);
  });

  it('the chat on screen comes to its tab, or stays beside a page', () => {
    const sets = opened(showChatSet(emptySets(), 'm1'), web(1));
    expect(sets.shown.active).toBe('browser:1');
    expect(showChatSet(sets, 'm1', { stay: true })).toBe(sets);
    expect(showChatSet(sets, 'm1').shown.active).toBe(CHAT_TAB);
    // Another chat is its own set, whatever stood beside the page.
    expect(names(showChatSet(sets, 'm2', { stay: true }))).toEqual(['chat']);
  });

  it('New chat starts with only its own tab, and what was opened in it starts the chat', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'));
    sets = sound(showNewSet(sets));
    expect(names(sets)).toEqual(['new']);
    expect(sets.shown.active).toBe(NEW_TAB);
    sets = opened(sets, file('notes.md'));
    sets = sound(startChatSet(sets, 'm2'));
    expect(names(sets)).toEqual(['chat', 'notes.md']);
    expect(sets.shown).toMatchObject({ chatId: 'm2', active: CHAT_TAB });
    // The next New chat starts fresh.
    expect(names(showNewSet(sets))).toEqual(['new']);
  });

  it('a chat New chat started while another set shows takes New chat’s tabs', () => {
    let sets = opened(showNewSet(emptySets()), file('notes.md'));
    // The trust gate asked, and the user went to another chat meanwhile.
    sets = showChatSet(sets, 'm1');
    sets = sound(startChatSet(sets, 'm2'));
    expect(names(sets)).toEqual(['chat', 'notes.md']);
    expect(setOf(sets, null)).toBeUndefined();
    expect(setOf(sets, 'm1')).toBeDefined();
    // Without New chat's set (a fork, a hand-off) the chat starts with its own tab only.
    expect(names(startChatSet(sets, 'm3'))).toEqual(['chat']);
    // One that has a set already is only shown.
    expect(names(startChatSet(showNewSet(sets), 'm2'))).toEqual(['chat', 'notes.md']);
  });

  it('Inbox shows over the set on screen and stays behind when the set changes', () => {
    const chat = showChatSet(emptySets(), 'm1');
    let sets = withShown(chat, showTemp(chat.shown, 'inbox'));
    expect(tabsOf(sets.shown).map((t) => t.id)).toEqual([CHAT_TAB, INBOX_TAB]);
    sets = sound(showChatSet(sets, 'm2'));
    expect(setOf(sets, 'm1')).toMatchObject({ temp: null, active: CHAT_TAB });
  });

  it('a tab can be open in several sets, and is one tab of the window', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'), web(1));
    sets = opened(showChatSet(sets, 'm2'), file('a.rs'), file('b.rs'));
    expect(allTabs(sets).map((t) => t.title || t.id)).toEqual(['a.rs', 'b.rs', 'browser:1']);
    const closed = everySet(sets, (s) => closeTabs(s, ['browser:1']));
    expect(allTabs(closed).map((t) => t.title)).toEqual(['a.rs', 'b.rs']);
    expect(everySet(sets, (s) => s)).toBe(sets);
  });
});

describe('closing New chat', () => {
  it('goes back to the chat before it; New chat’s tabs wait for it', () => {
    expect(newClosable(emptySets())).toBe(false);
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'));
    expect(newClosable(sets)).toBe(false);
    sets = opened(showNewSet(sets), file('notes.md'));
    expect(newClosable(sets)).toBe(true);
    expect(chatBefore(sets)).toBe('m1');
    sets = sound(closeNewSet(sets));
    expect(names(sets)).toEqual(['chat', 'a.rs']);
    // Back where the user was.
    expect(sets.shown.active).toBe(file('a.rs').id);
    expect(closeNewSet(sets)).toBe(sets);
    expect(names(showNewSet(sets))).toEqual(['new', 'notes.md']);
    // Never to a chat the window left: to the one before it, or nowhere.
    const two = showNewSet(showChatSet(showChatSet(emptySets(), 'm2'), 'm1'));
    const left = (id: string) => id === 'm1';
    expect(chatBefore(two, left)).toBe('m2');
    expect(closeNewSet(two, left).shown.chatId).toBe('m2');
    expect(newClosable(showNewSet(showChatSet(emptySets(), 'm1')), left)).toBe(false);
  });
});

describe('a chat that leaves', () => {
  it('archived or deleted, on screen: New chat takes its place, its set waits without documents', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'), doc('m1'));
    sets = opened(showChatSet(sets, 'm2'), doc('m1'));
    sets = sound(leaveChatSet(showChatSet(sets, 'm1'), 'm1'));
    expect(names(sets)).toEqual(['new']);
    expect(setOf(sets, 'm2')?.open).toEqual([]);
    // The Undo of an archive opens it again, with its tabs.
    expect(names(showChatSet(sets, 'm1'))).toEqual(['chat', 'a.rs']);
    // One that is not on screen only loses its documents.
    const other = leaveChatSet(opened(showChatSet(emptySets(), 'm2'), doc('m1')), 'm1');
    expect(names(other)).toEqual(['chat']);
  });

  it('gone: its set goes, and tabs with unsaved edits wait in New chat’s', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'), file('b.rs'), git(P));
    sets = showChatSet(sets, 'm2');
    const unsaved = (id: string) => id === file('b.rs').id;
    let next = sound(dropChatSet(sets, 'm1', unsaved));
    expect(setOf(next, 'm1')).toBeUndefined();
    expect(names(next)).toEqual(['chat']);
    expect(tabsOf(setOf(next, null) ?? next.shown).map((t) => t.title || t.kind)).toEqual(['new', 'b.rs']);
    expect(allTabs(next).map((t) => t.title)).toEqual(['b.rs']);
    // On screen: New chat shows, with them.
    next = sound(dropChatSet(showChatSet(sets, 'm1'), 'm1', unsaved));
    expect(names(next)).toEqual(['new', 'b.rs']);
    expect(next.shown.active).toBe(NEW_TAB);
    // Nothing unsaved: nothing waits.
    expect(
      setOf(
        dropChatSet(sets, 'm1', () => false),
        null,
      )?.open,
    ).toEqual([]);
    expect(names(dropChatSet(showChatSet(emptySets(), 'm1'), 'm1', () => true))).toEqual(['new']);
    expect(dropChatSet(sets, 'm9', () => false)).toBe(sets);
  });

  it('is known of every set, and of the tabs every set holds', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs', 'p2'));
    sets = opened(showChatSet(sets, 'm2'), doc('m3'));
    expect(strangersOfSets(sets, { chats: ['m2'], projects: ['p1'] })).toEqual({
      chats: ['m3', 'm1'],
      projects: ['p2'],
    });
  });
});

describe('storage', () => {
  const known = { chats: ['m1', 'm2', 'm3'], projects: [P] };
  const round = (sets: TabSets) => restoreSets(JSON.parse(JSON.stringify(storableSets(sets))), known);

  it('brings every set back, the one on screen on screen', () => {
    let sets = opened(showChatSet(emptySets(), 'm1'), file('a.rs'));
    sets = opened(showNewSet(sets), file('notes.md'));
    sets = opened(showChatSet(sets, 'm2'), git(P));
    const back = sound(round(sets));
    expect(names(back)).toEqual(['chat', 'git']);
    expect(back.shown.chatId).toBe('m2');
    expect(names(showChatSet(back, 'm1'))).toEqual(['chat', 'a.rs']);
    expect(names(showNewSet(back))).toEqual(['new', 'notes.md']);
  });

  it('keeps only sets with tabs of their own, and the most recent ones', () => {
    let sets = showChatSet(emptySets(), 'm1');
    sets = opened(showChatSet(sets, 'm2'), web(1));
    sets = showChatSet(sets, 'm3');
    expect(storableSets(sets).sets).toEqual([]);
    let many = emptySets();
    for (let i = 0; i < MAX_STORED_SETS + 5; i++) many = opened(showChatSet(many, `c${i}`), file('a.rs'));
    expect(storableSets(many).sets).toHaveLength(MAX_STORED_SETS);
    expect(storableSets(many).sets[0]?.chatId).toBe(`c${MAX_STORED_SETS + 3}`);
  });

  it('reads the one strip an earlier version kept as the set on screen', () => {
    const old = { chatId: 'm1', open: [file('a.rs')], active: file('a.rs').id, recent: [] };
    const back = sound(restoreSets(old, known));
    expect(names(back)).toEqual(['chat', 'a.rs']);
    expect(back.parked).toEqual([]);
  });

  it('leaves out the sets of chats that are gone or archived, and reads anything without failing', () => {
    let sets = opened(showChatSet(emptySets(), 'm9'), file('a.rs'));
    sets = opened(showChatSet(sets, 'm1'), file('b.rs'));
    const back = round(sets);
    expect(setOf(back, 'm9')).toBeUndefined();
    expect(back.parked).toEqual([]);
    for (const junk of [null, 7, 'x', [], {}, { sets: 7 }, { sets: [7, null, 'x', { chatId: 'm1' }] }])
      expect(names(sound(restoreSets(junk, known)))).toEqual(['new']);
    // The same chat twice: the first one counts.
    const twice = restoreSets({ chatId: 'm1', sets: [{ chatId: 'm1', open: [file('a.rs')] }] }, known);
    expect(twice.parked).toEqual([]);
  });

  it('joins New chat’s tabs to those of a chat on screen that is gone, its closed ones too', () => {
    let sets = opened(showNewSet(emptySets()), file('notes.md'), file('old.md'));
    sets = withShown(sets, closeTabs(sets.shown, [file('old.md').id]));
    sets = opened(showChatSet(sets, 'm9'), file('a.rs'), git(P));
    expect(sets.parked.map((s) => s.chatId)).toEqual([null]);
    // m9 is archived by the next start: its set is New chat's now, and New chat's own joins it.
    const back = sound(round(sets));
    expect(back.shown.chatId).toBeNull();
    expect(names(back)).toEqual(['new', 'a.rs', 'git', 'notes.md']);
    // The tab that was on screen still is; New chat's join behind it.
    expect(back.shown.active).toBe(gitId(P));
    expect(back.shown.closed.map((t) => t.title)).toEqual(['old.md']);
    expect(back.parked).toEqual([]);
  });
});
