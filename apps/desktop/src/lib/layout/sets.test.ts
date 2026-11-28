import { describe, expect, it } from 'vitest';
import {
  allTabs,
  chatBefore,
  closeNewSet,
  emptySets,
  everySet,
  leaveChatSet,
  MAX_STORED_SETS,
  mergeSets,
  newClosable,
  restoreSets,
  retireSet,
  SETS_KEY,
  setOf,
  showChatSet,
  showNewSet,
  storableSets,
  strangersOfSets,
  withShown,
  type SetsKnown,
  type TabSets,
} from './sets';
import {
  CHAT_TAB,
  closeTabs,
  docId,
  emptyStrip,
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
const Q = 'p2';
/** The chats of the tests and their projects: m1, m2 and m3 in p1, n1 in p2. */
const PROJECT_OF: Record<string, string> = { m1: P, m2: P, m3: P, n1: Q, m9: P };
const projectOf = (id: string) => PROJECT_OF[id] ?? null;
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
  projectId: projectOf(chatId),
  chatId,
});
const keep = { keep: true };

/** Opens chat `id` in its project's set. */
const chat = (sets: TabSets, id: string, options?: { stay?: boolean }) =>
  showChatSet(sets, id, projectOf(id), options);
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
  const keys = [sets.shown, ...sets.parked].map((s) => s.projectId);
  expect(new Set(keys).size, 'one set per project').toBe(keys.length);
  for (const s of sets.parked) expect(s.temp, 'Inbox shows only over the set on screen').toBeNull();
  for (const s of [sets.shown, ...sets.parked])
    if (s.chatId !== null) expect(projectOf(s.chatId), 'a head is a chat of its project').toBe(s.projectId);
  return sets;
}

describe('every project has its own tabs', () => {
  it('every chat of a project shows the same tabs; another project’s chat shows that project’s', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'), git(P));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'git']);
    sets = sound(chat(sets, 'm2'));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'git']);
    expect(sets.shown).toMatchObject({ projectId: P, chatId: 'm2', active: CHAT_TAB });
    sets = sound(chat(sets, 'n1'));
    expect(names(sets)).toEqual(['chat']);
    sets = opened(sets, file('b.rs', Q));
    sets = sound(chat(sets, 'm1'));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'git']);
    expect(sets.shown.chatId).toBe('m1');
    // The user asked for the chat: its tab is on screen, the others by recency.
    expect(sets.shown.active).toBe(CHAT_TAB);
    expect(neighbour(sets.shown, 1, 'recent')).toBe(gitId(P));
    expect(names(sound(chat(sets, 'n1')))).toEqual(['chat', 'b.rs']);
  });

  it('the head on screen comes to its tab, or stays beside a page', () => {
    const sets = opened(chat(emptySets(), 'm1'), web(1));
    expect(sets.shown.active).toBe('browser:1');
    expect(chat(sets, 'm1', { stay: true })).toBe(sets);
    expect(chat(sets, 'm1').shown.active).toBe(CHAT_TAB);
    // Another chat comes on screen, whatever stood beside the page.
    expect(chat(sets, 'm2', { stay: true }).shown).toMatchObject({ chatId: 'm2', active: CHAT_TAB });
  });

  it('New chat of a project is the head of the project’s tabs; the chat it starts takes its place', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'));
    sets = sound(showNewSet(sets, P));
    expect(names(sets)).toEqual(['new', 'a.rs']);
    expect(sets.shown.active).toBe(NEW_TAB);
    sets = opened(sets, file('notes.md'));
    sets = sound(chat(sets, 'm2'));
    expect(names(sets)).toEqual(['chat', 'a.rs', 'notes.md']);
    expect(sets.shown).toMatchObject({ chatId: 'm2', active: CHAT_TAB });
    // New chat of another project has that project's tabs.
    expect(names(showNewSet(sets, Q))).toEqual(['new']);
    expect(names(showNewSet(chat(sets, 'n1'), P))).toEqual(['new', 'a.rs', 'notes.md']);
  });

  it('Inbox shows over the set on screen and stays behind when the set changes', () => {
    const one = chat(emptySets(), 'm1');
    let sets = withShown(one, showTemp(one.shown, 'inbox'));
    expect(tabsOf(sets.shown).map((t) => t.id)).toEqual([CHAT_TAB, INBOX_TAB]);
    sets = sound(chat(sets, 'n1'));
    expect(setOf(sets, P)).toMatchObject({ temp: null, active: CHAT_TAB });
  });

  it('a tab can be open in several sets, and is one tab of the window', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'), web(1));
    sets = opened(chat(sets, 'n1'), file('a.rs'), file('b.rs', Q));
    expect(allTabs(sets).map((t) => t.title || t.id)).toEqual(['a.rs', 'b.rs', 'browser:1']);
    const closed = everySet(sets, (s) => closeTabs(s, ['browser:1']));
    expect(allTabs(closed).map((t) => t.title)).toEqual(['a.rs', 'b.rs']);
    expect(everySet(sets, (s) => s)).toBe(sets);
  });

  it('the set of no project hands its tabs to the first project that comes', () => {
    let sets = opened(showNewSet(emptySets(), null), web(1));
    expect(sets.shown.projectId).toBeNull();
    sets = sound(showNewSet(sets, P));
    expect(names(sets)).toEqual(['new', 'browser']);
    expect(setOf(sets, null)).toBeUndefined();
    // Without tabs of its own it never waits.
    expect(chat(emptySets(), 'm1').parked).toEqual([]);
  });
});

describe('closing New chat', () => {
  it('goes back to the chat before it, in its project’s tabs as they were left', () => {
    expect(newClosable(emptySets())).toBe(false);
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'));
    expect(newClosable(sets)).toBe(false);
    sets = opened(showNewSet(sets, Q), file('notes.md', Q));
    expect(newClosable(sets)).toBe(true);
    expect(chatBefore(sets)).toBe('m1');
    sets = sound(closeNewSet(sets, projectOf));
    expect(names(sets)).toEqual(['chat', 'a.rs']);
    // Back where the user was.
    expect(sets.shown.active).toBe(file('a.rs').id);
    expect(closeNewSet(sets, projectOf)).toBe(sets);
    expect(names(showNewSet(sets, Q))).toEqual(['new', 'notes.md']);
    // In the same project the chat takes New chat's place again, and the tab that showed shows.
    const same = sound(closeNewSet(showNewSet(chat(emptySets(), 'm1'), P), projectOf));
    expect(same.shown).toMatchObject({ chatId: 'm1', active: CHAT_TAB });
    const onFile = opened(chat(emptySets(), 'm1'), file('a.rs'));
    const shownBefore = sound(closeNewSet(showNewSet(onFile, P), projectOf));
    expect(shownBefore.shown).toMatchObject({ chatId: 'm1', active: file('a.rs').id });
    // Over Inbox: the tab Inbox returns to.
    const inbox = withShown(onFile, showTemp(onFile.shown, 'inbox'));
    expect(showNewSet(inbox, P).before).toEqual({ chatId: 'm1', tab: file('a.rs').id });
    // New chat moved to another project still goes back to the chat before it.
    expect(chatBefore(showNewSet(showNewSet(chat(emptySets(), 'm1'), P), Q))).toBe('m1');
    // Never to a chat the window left.
    const left = (id: string) => id === 'm1';
    expect(newClosable(showNewSet(chat(emptySets(), 'm1'), P), left)).toBe(false);
  });
});

describe('a chat that leaves', () => {
  it('archived or deleted: New chat takes its place at the head, the project’s tabs stay', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'), doc('m1'));
    sets = sound(leaveChatSet(sets, 'm1'));
    expect(names(sets)).toEqual(['new', 'a.rs']);
    // It was on screen (its document was): New chat is.
    expect(sets.shown.active).toBe(NEW_TAB);
    // The Undo of an archive opens it again, with the project's tabs.
    expect(names(chat(sets, 'm1'))).toEqual(['chat', 'a.rs']);
    // One that is the head of a waiting set gives New chat its place there.
    const other = leaveChatSet(chat(opened(chat(emptySets(), 'm1'), doc('m1')), 'n1'), 'm1');
    expect(setOf(other, P)).toMatchObject({ chatId: null, open: [] });
    expect(other.shown.chatId).toBe('n1');
    // The project's tab on screen stays on screen.
    const file1 = leaveChatSet(opened(chat(emptySets(), 'm1'), file('a.rs')), 'm1');
    expect(file1.shown.active).toBe(file('a.rs').id);
    expect(leaveChatSet(file1, 'm7')).toBe(file1);
  });

  it('is known of every set, and of the tabs every set holds', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs', 'p3'));
    sets = opened(chat(sets, 'n1'), doc('m3'));
    expect(strangersOfSets(sets, { chats: ['n1'], projects: [P] })).toEqual({
      chats: ['m3', 'm1'],
      projects: [Q, 'p3'],
    });
  });
});

describe('a project that is gone', () => {
  it('takes its set along; only what stays of it joins the set on screen', () => {
    let sets = opened(chat(emptySets(), 'n1'), file('kept.rs', Q), file('old.rs', Q), git(P), web(1));
    sets = withShown(sets, closeTabs(sets.shown, [file('old.rs', Q).id]));
    sets = opened(chat(sets, 'm1'), file('a.rs'));
    // The edits the user keeps; Git of another project, a page and a clean file close.
    const stays = (t: TabRef) => t.id === file('kept.rs', Q).id;
    let next = sound(retireSet(sets, Q, P, stays));
    expect(setOf(next, Q)).toBeUndefined();
    expect(names(next)).toEqual(['chat', 'a.rs', 'kept.rs']);
    expect(allTabs(next).map((t) => t.title)).toEqual(['a.rs', 'kept.rs']);
    // Its closed tabs go with it.
    expect(next.shown.closed).toEqual([]);
    // On screen: New chat of the project that takes its place.
    const there = chat(sets, 'n1');
    next = sound(retireSet(withShown(there, showTemp(there.shown, 'inbox')), Q, P, stays));
    expect(next.shown).toMatchObject({ projectId: P, chatId: null, active: NEW_TAB });
    expect(names(next)).toEqual(['new', 'a.rs', 'kept.rs']);
    expect(retireSet(sets, 'p9', P, stays)).toBe(sets);
  });
});

describe('merging sets', () => {
  it('the leading set keeps its head, its order and its tab on screen; each tab is there once', () => {
    let into = openTab(openTab(emptyStrip(P), file('a.rs'), keep), file('p.rs'));
    into = { ...into, chatId: 'm1', active: CHAT_TAB, recent: [CHAT_TAB, file('p.rs').id, file('a.rs').id] };
    let from = openTab(openTab(openTab(emptyStrip(P), file('b.rs'), keep), file('a.rs'), keep), file('q.rs'));
    from = closeTabs(openTab(from, file('c.rs'), keep), [file('c.rs').id]);
    const merged = mergeSets(into, from);
    expect(tabsOf(merged).map((t) => t.title || t.kind)).toEqual(['chat', 'a.rs', 'p.rs', 'b.rs', 'q.rs']);
    expect(merged.chatId).toBe('m1');
    expect(merged.active).toBe(CHAT_TAB);
    // One preview: the leading set's.
    expect(merged.open.filter((t) => t.preview).map((t) => t.title)).toEqual(['p.rs']);
    expect(new Set(merged.recent)).toEqual(new Set(tabsOf(merged).map((t) => t.id)));
    expect(merged.recent).toHaveLength(5);
    expect(merged.closed.map((t) => t.title)).toEqual(['c.rs']);
    expect(mergeSets(into, emptyStrip(P))).toBe(into);
  });
});

describe('storage', () => {
  const known: SetsKnown = { chats: ['m1', 'm2', 'm3', 'n1'], projects: [P, Q], projectOf, composer: P };
  const round = (sets: TabSets, k = known) =>
    restoreSets(JSON.parse(JSON.stringify({ [SETS_KEY]: storableSets(sets) })), k);

  it('brings every project’s set back with its head, the one on screen on screen', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'));
    sets = opened(showNewSet(sets, Q), file('notes.md', Q));
    const back = sound(round(sets));
    expect(names(back)).toEqual(['new', 'notes.md']);
    expect(back.shown.projectId).toBe(Q);
    expect(chatBefore(back)).toBe('m1');
    expect(setOf(back, P)).toMatchObject({ chatId: 'm1' });
    expect(names(chat(back, 'm2'))).toEqual(['chat', 'a.rs']);
  });

  it('keeps only sets with tabs of their own, and the most recent ones', () => {
    let sets = chat(emptySets(), 'm1');
    sets = chat(sets, 'n1');
    expect(storableSets(sets).sets.map((s) => s.projectId)).toEqual([Q]);
    let many = emptySets();
    for (let i = 0; i < MAX_STORED_SETS + 5; i++) many = opened(showNewSet(many, `x${i}`), file('a.rs'));
    const kept = storableSets(many).sets;
    expect(kept).toHaveLength(MAX_STORED_SETS + 1);
    expect(kept[1]?.projectId).toBe(`x${MAX_STORED_SETS + 3}`);
  });

  it('leaves out the set of a project that is gone; on screen, New chat of the composer’s shows', () => {
    let sets = opened(chat(emptySets(), 'm1'), file('a.rs'));
    sets = opened(chat(sets, 'n1'), file('b.rs', Q));
    const without = { ...known, projects: [P] };
    const back = sound(round(sets, without));
    expect(back.shown).toMatchObject({ projectId: P, chatId: null, active: NEW_TAB });
    expect(names(back)).toEqual(['new', 'a.rs']);
    expect(back.parked).toEqual([]);
    // A head that is gone, or of another project, gives New chat its place.
    const gone = { ...known, chats: ['m2'] };
    expect(round(chat(emptySets(), 'm1'), gone).shown.chatId).toBeNull();
    const moved = { ...known, projectOf: () => Q };
    expect(round(opened(chat(emptySets(), 'm1'), file('a.rs')), moved).shown.chatId).toBeNull();
  });

  it('reads anything without failing', () => {
    for (const junk of [null, 7, 'x', [], {}, { [SETS_KEY]: 7 }, { [SETS_KEY]: { sets: [7, null, 'x'] } }])
      expect(names(sound(restoreSets(junk, known)))).toEqual(['new']);
    // The same project twice: the first one counts.
    const twice = restoreSets(
      { [SETS_KEY]: { sets: [{ projectId: P }, { projectId: P, open: [file('a.rs')] }] } },
      known,
    );
    expect(names(twice)).toEqual(['new']);
    expect(twice.parked).toEqual([]);
  });
});

describe('an earlier version’s sets, one per chat', () => {
  const known: SetsKnown = { chats: ['m1', 'm2', 'm3', 'n1'], projects: [P, Q], projectOf, composer: Q };
  const strip = (chatId: string | null, tabs: TabRef[], active?: string) => ({
    chatId,
    open: tabs,
    active: active ?? (chatId === null ? NEW_TAB : CHAT_TAB),
    recent: [active ?? (chatId === null ? NEW_TAB : CHAT_TAB), ...tabs.map((t) => t.id)],
    closed: [],
  });

  it('join their project’s set once, each tab once, the most recent leading', () => {
    const old = {
      ...strip('m2', [file('b.rs'), file('a.rs')], file('a.rs').id),
      projectId: P,
      sideBar: true,
      sets: [
        strip('n1', [git(Q)]),
        strip('m1', [file('a.rs'), file('c.rs')]),
        strip(null, [file('notes.md', Q)]),
        strip('m3', [file('d.rs')]),
      ],
    };
    const back = sound(restoreSets(old, known));
    expect(back.shown).toMatchObject({ projectId: P, chatId: 'm2', active: file('a.rs').id });
    expect(names(back)).toEqual(['chat', 'b.rs', 'a.rs', 'c.rs', 'd.rs']);
    // New chat's set joined the composer's project.
    expect(back.parked.map((s) => s.projectId)).toEqual([Q]);
    expect(tabsOf(back.parked[0] ?? emptyStrip()).map((t) => t.title || t.kind)).toEqual([
      'chat',
      'git',
      'notes.md',
    ]);
    expect(back.before).toBeNull();
  });

  it('read the one strip of an older version; New chat on screen goes back to the chat before it', () => {
    const one = sound(restoreSets(strip('m1', [file('a.rs')], file('a.rs').id), known));
    expect(names(one)).toEqual(['chat', 'a.rs']);
    expect(one.shown.projectId).toBe(P);
    const fresh = sound(restoreSets({ ...strip(null, [file('x.rs', Q)]), sets: [strip('m1', [])] }, known));
    expect(fresh.shown).toMatchObject({ projectId: Q, chatId: null });
    expect(fresh.before).toEqual({ chatId: 'm1', tab: CHAT_TAB });
  });

  it('put every tab of an old strip among its own project’s tabs', () => {
    const shown = (sets: TabSets, project: string) =>
      tabsOf(setOf(sets, project) ?? emptyStrip()).map((t) => t.title || t.kind);
    // The one strip of an older version: a chat of p1 with p1's file, and p2's Git, file, a file
    // of a p2 chat's folder that names no project and a p2 chat's plan; p2's Git on screen.
    const loose = {
      id: targetId('file', { base: 'C:\\wt\\n1', path: 'x.rs' }),
      kind: 'file',
      title: 'x.rs',
      projectId: null,
      target: { scope: { kind: 'chat', id: 'n1' }, base: 'C:\\wt\\n1', path: 'x.rs' },
    };
    const one = {
      ...strip('m1', [file('a.rs'), git(Q), file('b.rs', Q), loose as TabRef, doc('n1')], gitId(Q)),
      closed: [file('c.rs', Q), file('old.rs')],
    };
    const back = sound(restoreSets(one, known));
    expect(back.shown).toMatchObject({ projectId: P, chatId: 'm1' });
    expect(names(back)).toEqual(['chat', 'a.rs']);
    // Its tab on screen went to its project: the most recent one that stayed shows.
    expect(back.shown.active).toBe(file('a.rs').id);
    expect(back.shown.closed.map((t) => t.title)).toEqual(['old.rs']);
    // p2 had no set: it has one now, with its New chat, its tabs in their order, its closed one.
    expect(setOf(back, Q)).toMatchObject({ chatId: null, active: NEW_TAB });
    expect(shown(back, Q)).toEqual(['new', 'git', 'b.rs', 'x.rs', 'Plan']);
    expect(setOf(back, Q)?.open.every((t) => t.projectId === Q)).toBe(true);
    expect(setOf(back, Q)?.closed.map((t) => t.title)).toEqual(['c.rs']);
    // A version with every chat's own tabs: p2's tabs join the set of p2's chat, behind its own.
    const perChat = {
      ...strip('m1', [file('a.rs'), file('b.rs', Q)]),
      sets: [strip('n1', [git(Q)]), strip('m2', [file('d.rs', Q)])],
    };
    const joined = sound(restoreSets(perChat, known));
    expect(names(joined)).toEqual(['chat', 'a.rs']);
    expect(setOf(joined, Q)).toMatchObject({ chatId: 'n1' });
    expect(shown(joined, Q)).toEqual(['chat', 'git', 'b.rs', 'd.rs']);
    // A set of this version that holds another project's tab gives it to that project too.
    const mixed = {
      [SETS_KEY]: {
        sets: [
          { ...strip('m1', [file('a.rs'), git(Q)], gitId(Q)), projectId: P },
          { ...strip('n1', []), projectId: Q },
        ],
        before: null,
      },
    };
    const fixed = sound(restoreSets(mixed, known));
    expect([names(fixed), fixed.shown.active]).toEqual([['chat', 'a.rs'], file('a.rs').id]);
    expect(shown(fixed, Q)).toEqual(['chat', 'git']);
    // Stored again, they stay so.
    const again = restoreSets(JSON.parse(JSON.stringify({ [SETS_KEY]: storableSets(fixed) })), known);
    expect([names(again), shown(again, Q)]).toEqual([
      ['chat', 'a.rs'],
      ['chat', 'git'],
    ]);
  });

  it('leave out a waiting set of a chat that is gone; on screen its tabs stay at its project’s New chat', () => {
    // m9 is archived: it is not among the chats, yet its project is known.
    const old = { ...strip('m9', [file('a.rs')]), sets: [strip('m7', [file('z.rs')]), strip('m1', [])] };
    const back = sound(restoreSets(old, known));
    expect(back.shown).toMatchObject({ projectId: P, chatId: null });
    expect(names(back)).toEqual(['new', 'a.rs']);
    expect(allTabs(back).map((t) => t.title)).toEqual(['a.rs']);
    expect(back.parked).toEqual([]);
    // Closing New chat goes back to the chat that showed before.
    expect(back.before).toEqual({ chatId: 'm1', tab: CHAT_TAB });
    // A chat of no project the app knows: its tabs stay at the composer's project's New chat.
    const lost = sound(
      restoreSets({ ...strip('m9', [file('x.rs', Q)]) }, { ...known, projectOf: () => 'p9' }),
    );
    expect(lost.shown).toMatchObject({ projectId: Q, chatId: null });
    expect(names(lost)).toEqual(['new', 'x.rs']);
    // A chat that is there, of a project that is not, heads no set.
    const moved = sound(
      restoreSets(strip('m1', [file('x.rs', Q)]), {
        ...known,
        projectOf: (id) => (id === 'm1' ? 'p9' : projectOf(id)),
      }),
    );
    expect(moved.shown).toMatchObject({ projectId: Q, chatId: null });
  });
});
