import { describe, expect, it } from 'vitest';
import {
  activate,
  CHAT_TAB,
  closable,
  closeOthers,
  closeTabs,
  closeToRight,
  docId,
  dropChat,
  dropProject,
  emptyStrip,
  forgetClosed,
  gitId,
  hasPanels,
  INBOX_TAB,
  makeRoom,
  MAX_CLOSED,
  MAX_TABS,
  moveTab,
  neighbour,
  NEW_TAB,
  openTab,
  overflow,
  patchTab,
  pathKey,
  reopenClosed,
  restore,
  retargetTab,
  showHead,
  showTemp,
  storable,
  strangers,
  tabsOf,
  tabsOfProject,
  targetId,
  untitledId,
  type Strip,
  type TabRef,
  type TabTarget,
} from './strip';

const P = 'p1';
const target = (path: string, project = P): TabTarget => ({
  scope: { kind: 'project', id: project },
  base: `C:\\src\\${project}`,
  path,
});
const file = (path: string, project = P): TabRef => ({
  id: targetId('file', target(path, project)),
  kind: 'file',
  title: path.split('/').pop() ?? path,
  projectId: project,
  target: target(path, project),
});
const git = (project: string): TabRef => ({
  id: gitId(project),
  kind: 'git',
  title: '',
  projectId: project,
});
const web = (n: number): TabRef => ({ id: `browser:${n}`, kind: 'browser', title: '', projectId: null });
const html = (path: string): TabRef => ({
  id: targetId('browser', target(path)),
  kind: 'browser',
  title: path,
  projectId: P,
  target: target(path),
});
const doc = (chatId: string): TabRef => ({
  id: docId(chatId, 'plan'),
  kind: 'doc',
  title: 'Plan',
  projectId: P,
  chatId,
});

const ids = (s: Strip) => tabsOf(s).map((t) => t.id);
/** Short names: the kind for tabs without a title. */
const names = (s: Strip) => tabsOf(s).map((t) => t.title || t.kind);
/** A strip with the chat `m1` and these files. */
const withFiles = (...paths: string[]): Strip =>
  paths.reduce((s, p) => openTab(s, file(p)), showHead(emptyStrip(), 'm1'));
/** What the model promises about every strip. */
function sound(s: Strip): Strip {
  const all = ids(s);
  expect(new Set(all).size, 'ids are unique').toBe(all.length);
  expect(all, 'the active tab is on screen').toContain(s.active);
  expect(s.recent[0], 'the active tab is the most recent').toBe(s.active);
  expect(new Set(s.recent), 'every tab has its place by recency').toEqual(new Set(all));
  expect(s.recent.length).toBe(all.length);
  if (s.temp) expect(s.active, 'a temporary tab is on screen').toBe(s.temp);
  else expect(s.back, 'only a temporary tab returns').toBeNull();
  if (s.back) expect(all, 'it returns to a tab that is there').toContain(s.back);
  return s;
}

describe('the first tab', () => {
  it('is New chat in a set that no chat heads, without a close mark of its own', () => {
    const s = sound(emptyStrip());
    expect(ids(s)).toEqual([NEW_TAB]);
    expect(closable(s, NEW_TAB)).toBe(false);
    expect(closeTabs(s, [NEW_TAB])).toBe(s);
  });

  it('is the chat New chat started, which never closes; another chat of the project takes its place', () => {
    let s = sound(showHead(openTab(emptyStrip(), file('a.rs')), 'm1'));
    expect(tabsOf(s)[0]).toMatchObject({ id: CHAT_TAB, kind: 'chat', chatId: 'm1' });
    expect(ids(s)).toEqual([CHAT_TAB, file('a.rs').id]);
    expect(s.active).toBe(CHAT_TAB);
    s = activate(s, file('a.rs').id);
    expect(sound(showHead(s, 'm1')).active).toBe(CHAT_TAB);
    const other = sound(showHead(s, 'm2'));
    expect(tabsOf(other)[0]).toMatchObject({ id: CHAT_TAB, chatId: 'm2' });
    expect(ids(other)).toEqual([CHAT_TAB, file('a.rs').id]);
    expect(closable(s, CHAT_TAB)).toBe(false);
    expect(closeTabs(s, [CHAT_TAB])).toBe(s);
  });

  it('carries the set’s project; in the set of no project the chat’s, and New chat the composer’s', () => {
    const projects = { chat: 'p7', composer: 'p8' };
    expect(tabsOf(emptyStrip(), projects)[0]?.projectId).toBe('p8');
    expect(tabsOf(emptyStrip('p1'), projects)[0]?.projectId).toBe('p1');
    const s = showTemp(showHead(emptyStrip(), 'm1'), 'inbox');
    expect(tabsOf(s, projects).map((t) => t.projectId)).toEqual(['p7', null]);
    expect(tabsOf({ ...s, projectId: 'p1' }, projects).map((t) => t.projectId)).toEqual(['p1', null]);
  });

  it('changes from chat to chat and to New chat, keeping its place and the documents', () => {
    let s = activate(withFiles('a.rs', 'b.rs'), file('a.rs').id);
    s = sound(showHead(s, 'm2', { stay: true }));
    expect(s).toMatchObject({ chatId: 'm2', active: file('a.rs').id });
    expect(names(s)).toEqual(['chat', 'a.rs', 'b.rs']);
    s = sound(showHead(s, null, { stay: true }));
    expect(ids(s)).toEqual([NEW_TAB, file('a.rs').id, file('b.rs').id]);
    // New chat takes the chat's place by recency.
    expect(s.recent).toEqual([file('a.rs').id, file('b.rs').id, NEW_TAB]);
    s = sound(showHead(s, 'm3'));
    expect(s).toMatchObject({ chatId: 'm3', active: CHAT_TAB });
    expect(showHead(s, 'm3', { stay: true })).toBe(s);
  });

  it('takes New chat’s place beside a page without leaving the page', () => {
    const s = sound(showHead(openTab(emptyStrip(), web(1)), 'm1', { stay: true }));
    expect(ids(s)).toEqual([CHAT_TAB, 'browser:1']);
    expect(s.active).toBe('browser:1');
  });
});

describe('opening', () => {
  it('gives every file a tab of its own at the end, whatever is active', () => {
    let s = withFiles('a.rs');
    s = openTab(s, file('b.rs'));
    expect(names(s)).toEqual(['chat', 'a.rs', 'b.rs']);
    s = sound(openTab(activate(s, file('a.rs').id), file('c.rs')));
    expect(names(s)).toEqual(['chat', 'a.rs', 'b.rs', 'c.rs']);
    expect(s.active).toBe(file('c.rs').id);
  });

  it('activates what is open already and takes the line and the mode', () => {
    let s = openTab(showHead(emptyStrip(), 'm1'), file('a.rs'));
    s = activate(s, CHAT_TAB);
    s = sound(openTab(s, { ...file('a.rs'), reveal: { n: 1, line: 21 }, mode: 'diff' }));
    expect(ids(s)).toHaveLength(2);
    expect(tabsOf(s)[1]).toMatchObject({ reveal: { n: 1, line: 21 }, mode: 'diff' });
    expect(s.active).toBe(file('a.rs').id);
  });

  it('one file is one tab, however it is spelled', () => {
    expect(targetId('browser', target('docs/X.html'))).toBe(targetId('browser', target('docs/x.html')));
    expect(targetId('file', { base: 'C:\\SRC\\p1', path: 'Docs/x.html' })).toBe(
      targetId('file', { base: 'c:\\src\\P1', path: 'docs/X.HTML' }),
    );
    let s = openTab(showHead(emptyStrip(), 'm1'), html('docs/X.html'));
    s = openTab(activate(s, CHAT_TAB), html('docs/x.html'));
    expect(ids(s)).toHaveLength(2);
    expect(s.active).toBe(html('docs/x.html').id);
    expect(pathKey('Ä.RS')).toBe('ä.rs');
    // A file and its page are two tabs.
    expect(targetId('file', target('docs/x.html'))).not.toBe(targetId('browser', target('docs/x.html')));
  });

  it('in the background does not switch', () => {
    let s = openTab(withFiles('a.rs'), file('b.rs'), { background: true });
    expect(s.active).toBe(file('a.rs').id);
    expect(ids(s)).toHaveLength(3);
    s = sound(openTab(s, file('c.rs'), { background: true }));
    expect(s.active).toBe(file('a.rs').id);
    expect(names(s)).toEqual(['chat', 'a.rs', 'b.rs', 'c.rs']);
  });

  it('in the background is the next by recency: where Ctrl+Tab goes, and not the first to give way', () => {
    const s = sound(openTab(withFiles('a.rs', 'b.rs'), file('c.rs'), { background: true }));
    expect(s.recent).toEqual([file('b.rs').id, file('c.rs').id, file('a.rs').id, CHAT_TAB]);
    expect(neighbour(s, 1, 'recent')).toBe(file('c.rs').id);
    // One that is open already keeps its place.
    expect(openTab(s, file('a.rs'), { background: true }).recent).toEqual(s.recent);
  });
});

describe('closing', () => {
  it('the active tab hands over to its left neighbour', () => {
    let s = withFiles('a.rs', 'b.rs', 'c.rs');
    s = activate(s, file('a.rs').id);
    s = activate(s, file('c.rs').id);
    // a.rs was the last one used; b.rs is the neighbour.
    s = sound(closeTabs(s, [file('c.rs').id]));
    expect(s.active).toBe(file('b.rs').id);
    s = sound(closeTabs(s, [file('b.rs').id]));
    expect(s.active).toBe(file('a.rs').id);
    s = sound(closeTabs(s, [file('a.rs').id]));
    expect(s.active).toBe(CHAT_TAB);
  });

  it('another tab leaves the active one', () => {
    let s = withFiles('a.rs', 'b.rs');
    s = sound(closeTabs(s, [file('a.rs').id]));
    expect(s.active).toBe(file('b.rs').id);
    s = sound(closeTabs(s, ['not there']));
    expect(names(s)).toEqual(['chat', 'b.rs']);
  });

  it('several at once: the nearest tab to the left that stays', () => {
    const s = withFiles('a.rs', 'b.rs', 'c.rs', 'd.rs');
    const next = sound(closeTabs(s, [file('d.rs').id, file('c.rs').id, file('b.rs').id]));
    expect(next.active).toBe(file('a.rs').id);
  });

  it('others and to the right', () => {
    const s = withFiles('a.rs', 'b.rs', 'c.rs');
    expect(names(sound(closeOthers(s, file('b.rs').id)))).toEqual(['chat', 'b.rs']);
    expect(closeOthers(s, file('b.rs').id).active).toBe(file('b.rs').id);
    expect(names(sound(closeToRight(s, file('a.rs').id)))).toEqual(['chat', 'a.rs']);
    expect(closeToRight(s, file('a.rs').id).active).toBe(file('a.rs').id);
    expect(closeToRight(s, 'nothing')).toBe(s);
    expect(names(sound(closeOthers(s, CHAT_TAB)))).toEqual(['chat']);
  });

  it('reopens the last closed at the end; 20 are kept', () => {
    let s = withFiles('a.rs', 'b.rs', 'c.rs');
    s = closeToRight(s, file('a.rs').id);
    s = sound(reopenClosed(s));
    expect(names(s)).toEqual(['chat', 'a.rs', 'c.rs']);
    expect(s.closed.map((t) => t.title)).toEqual(['b.rs']);
    s = sound(reopenClosed(reopenClosed(s)));
    expect(s.closed).toEqual([]);
    expect(reopenClosed(s)).toBe(s);
    // Opened another way, it is not waiting to be opened again.
    s = openTab(closeTabs(s, [file('a.rs').id]), file('a.rs'));
    expect(s.closed).toEqual([]);
    let many = showHead(emptyStrip(), 'm1');
    for (let i = 0; i < MAX_CLOSED + 5; i++)
      many = closeTabs(openTab(many, file(`f${i}.rs`)), [file(`f${i}.rs`).id]);
    expect(many.closed).toHaveLength(MAX_CLOSED);
    expect(many.closed[0]?.title).toBe(`f${MAX_CLOSED + 4}.rs`);
  });
});

describe('temporary tabs', () => {
  it('Inbox shows at the end, active, and goes when another tab shows', () => {
    const s = withFiles('a.rs');
    const shown = sound(showTemp(s, 'inbox'));
    expect(ids(shown)).toEqual([CHAT_TAB, file('a.rs').id, INBOX_TAB]);
    expect(shown.active).toBe(INBOX_TAB);
    expect(closable(shown, INBOX_TAB)).toBe(true);
    expect(showTemp(shown, 'inbox')).toBe(shown);
    const left = sound(activate(shown, CHAT_TAB));
    expect(ids(left)).toEqual([CHAT_TAB, file('a.rs').id]);
    // A tab that opens is another tab that shows.
    expect(ids(sound(openTab(shown, git(P))))).toEqual([CHAT_TAB, file('a.rs').id, gitId(P)]);
    // One that opens behind it is not.
    expect(sound(openTab(shown, git(P), { background: true })).active).toBe(INBOX_TAB);
  });

  it('closing one returns to the tab the user came from', () => {
    let s = activate(withFiles('a.rs', 'b.rs'), file('a.rs').id);
    s = sound(closeTabs(showTemp(s, 'inbox'), [INBOX_TAB]));
    expect(s.active).toBe(file('a.rs').id);
    expect(s.closed).toEqual([]);
  });

  it('a return place that closes meanwhile hands over to its left neighbour', () => {
    let s = showTemp(withFiles('a.rs', 'b.rs'), 'inbox');
    s = sound(closeTabs(s, [file('b.rs').id]));
    expect(s.active).toBe(INBOX_TAB);
    expect(s.back).toBe(file('a.rs').id);
    s = sound(closeTabs(s, [file('a.rs').id, INBOX_TAB]));
    expect(s.active).toBe(CHAT_TAB);
  });

  it('a tab opened behind it leaves the return place as it is', () => {
    let s = openTab(showHead(emptyStrip(), 'm1'), file('a.rs'));
    s = showTemp(s, 'inbox');
    s = sound(openTab(s, file('b.rs'), { background: true }));
    expect(names(s)).toEqual(['chat', 'a.rs', 'b.rs', 'inbox']);
    expect(sound(closeTabs(s, [INBOX_TAB])).active).toBe(file('a.rs').id);
  });

  it('a chat that starts takes the place of New chat; Inbox stays after it only when asked to', () => {
    const s = sound(showTemp(emptyStrip(), 'inbox'));
    expect(ids(s)).toEqual([NEW_TAB, INBOX_TAB]);
    expect(sound(activate(s, NEW_TAB)).active).toBe(NEW_TAB);
    expect(ids(activate(s, NEW_TAB))).toEqual([NEW_TAB]);
    expect(sound(showHead(s, 'm1')).active).toBe(CHAT_TAB);
    // The chat opens beside nothing: Inbox stays only when asked to.
    const beside = sound(showHead(s, 'm1', { stay: true }));
    expect(ids(beside)).toEqual([CHAT_TAB, INBOX_TAB]);
    expect(beside.back).toBe(CHAT_TAB);
  });

  it('Close others of a temporary tab keeps it, with the first tab to return to', () => {
    const s = sound(closeOthers(showTemp(withFiles('a.rs'), 'inbox'), INBOX_TAB));
    expect(ids(s)).toEqual([CHAT_TAB, INBOX_TAB]);
    expect(s.back).toBe(CHAT_TAB);
  });
});

describe('order', () => {
  it('moves opened tabs; the first stays first and a temporary one last', () => {
    const s = showTemp(withFiles('a.rs', 'b.rs', 'c.rs'), 'inbox');
    expect(names(sound(moveTab(s, file('c.rs').id, 0)))).toEqual(['chat', 'c.rs', 'a.rs', 'b.rs', 'inbox']);
    expect(names(moveTab(s, file('a.rs').id, 2))).toEqual(['chat', 'b.rs', 'a.rs', 'c.rs', 'inbox']);
    expect(names(moveTab(s, file('a.rs').id, 99))).toEqual(['chat', 'b.rs', 'c.rs', 'a.rs', 'inbox']);
    expect(moveTab(s, file('a.rs').id, 1)).toBe(s);
    expect(moveTab(s, CHAT_TAB, 2)).toBe(s);
    expect(moveTab(s, INBOX_TAB, 1)).toBe(s);
  });

  it('cycles by recency and by place, around the ends', () => {
    const s = withFiles('a.rs', 'b.rs');
    // recent: b, a, chat; strip: chat, a, b
    expect(neighbour(s, 1, 'recent')).toBe(file('a.rs').id);
    expect(neighbour(s, -1, 'recent')).toBe(CHAT_TAB);
    expect(neighbour(s, 1, 'strip')).toBe(CHAT_TAB);
    expect(neighbour(s, -1, 'strip')).toBe(file('a.rs').id);
    expect(neighbour(emptyStrip(), 1, 'recent')).toBe(NEW_TAB);
    expect(neighbour(showTemp(s, 'inbox'), 1, 'recent')).toBe(file('b.rs').id);
  });
});

describe('a tab that changes', () => {
  it('takes a title, a line or a mode', () => {
    const s = withFiles('a.rs');
    expect(
      tabsOf(patchTab(s, file('a.rs').id, { reveal: { n: 2, line: 3 }, mode: 'blame' }))[1],
    ).toMatchObject({
      reveal: { n: 2, line: 3 },
      mode: 'blame',
    });
    expect(patchTab(s, 'gone', { title: 'x' })).toBe(s);
  });

  it('follows its renamed file, and never takes the place of another tab', () => {
    let s = showTemp(withFiles('a.rs', 'b.rs'), 'inbox');
    s = sound(retargetTab(s, file('b.rs').id, file('c.rs')));
    expect(names(s)).toEqual(['chat', 'a.rs', 'c.rs', 'inbox']);
    expect(s.back).toBe(file('c.rs').id);
    expect(retargetTab(s, file('a.rs').id, file('c.rs'))).toBe(s);
    expect(retargetTab(s, 'gone', file('d.rs'))).toBe(s);
    // Only its spelling changed: the same tab, with the new name.
    const renamed = retargetTab(s, file('a.rs').id, { ...file('A.rs'), title: 'A.rs' });
    expect(names(renamed)).toEqual(['chat', 'A.rs', 'c.rs', 'inbox']);
  });

  it('an unsaved new file becomes the file it is saved as', () => {
    const fresh: TabRef = { id: untitledId(1), kind: 'file', title: '', projectId: P, untitled: 1 };
    let s = openTab(showHead(emptyStrip(), 'm1'), fresh);
    s = sound(retargetTab(s, untitledId(1), file('notes.md')));
    expect(tabsOf(s)[1]).toMatchObject({ id: file('notes.md').id, title: 'notes.md', untitled: undefined });
  });
});

describe('a full strip', () => {
  const full = (n: number) => withFiles(...Array.from({ length: n }, (_, i) => `f${i}.rs`));

  it('has room for 60 tabs', () => {
    expect(overflow(full(MAX_TABS - 1), () => false)).toBeNull();
    expect(overflow(full(MAX_TABS), () => false)).toBe(file('f0.rs').id);
  });

  it('lets the least recent clean file go, never unsaved edits, Git or a page', () => {
    let s = showHead(emptyStrip(), 'm1');
    s = openTab(s, git('p1'));
    s = openTab(s, web(1));
    s = openTab(s, html('docs/x.html'));
    s = openTab(s, doc('m1'));
    for (let i = 0; i < MAX_TABS; i++) s = openTab(s, file(`f${i}.rs`));
    const unsaved = new Set([file('f0.rs').id, file('f1.rs').id]);
    expect(overflow(s, (id) => unsaved.has(id))).toBe(file('f2.rs').id);
    // Used again, it is not the least recent any more.
    s = activate(activate(s, file('f2.rs').id), CHAT_TAB);
    expect(overflow(s, (id) => unsaved.has(id))).toBe(file('f3.rs').id);
    // Nothing that may go: the strip grows.
    expect(overflow(s, () => true)).toBeNull();
  });

  it('never drops the tab on screen', () => {
    let s = showHead(emptyStrip(), 'm1');
    for (let i = 0; i < MAX_TABS; i++) s = openTab(s, git(`p${i}`));
    s = openTab(s, file('only.rs'));
    expect(overflow(s, () => false)).toBeNull();
    expect(overflow(activate(s, CHAT_TAB), () => false)).toBe(file('only.rs').id);
  });

  it('makes room until there is some, or nothing more may go', () => {
    const s = full(MAX_TABS + 14);
    const roomy = sound(makeRoom(s, () => false));
    expect(ids(roomy)).toHaveLength(MAX_TABS);
    // The least recent went, the last of them first in the list of closed ones.
    expect(roomy.closed.map((t) => t.title).slice(0, 2)).toEqual(['f14.rs', 'f13.rs']);
    expect(makeRoom(roomy, () => false)).toBe(roomy);
    expect(makeRoom(s, () => true)).toBe(s);
    expect(ids(makeRoom(s, (id) => id !== file('f9.rs').id))).toHaveLength(MAX_TABS + 14);
  });

  it('can let what went come back after everything closed before it', () => {
    const before = closeTabs(full(MAX_TABS + 2), [file('f5.rs').id]);
    const s = sound(makeRoom(before, () => false, { last: true }));
    expect(s.closed.map((t) => t.title)).toEqual(['f5.rs', 'f0.rs', 'f1.rs']);
  });
});

describe('a project or chat that is gone', () => {
  it('takes a project’s tabs along, the closed ones too', () => {
    let s = withFiles('a.rs');
    s = openTab(s, file('b.rs', 'p2'));
    s = openTab(s, git('p2'));
    s = openTab(s, file('c.rs', 'p2'));
    s = closeTabs(s, [file('c.rs', 'p2').id]);
    expect(tabsOfProject(s, 'p2').map((t) => t.id)).toEqual([file('b.rs', 'p2').id, gitId('p2')]);
    const next = sound(dropProject(s, 'p2'));
    expect(names(next)).toEqual(['chat', 'a.rs']);
    expect(next.closed).toEqual([]);
    expect(next.active).toBe(file('a.rs').id);
    expect(dropProject(next, 'p2')).toBe(next);
  });

  it('a chat takes its documents along, and New chat takes its place at the head', () => {
    let s = openTab(withFiles('a.rs'), doc('m1'));
    s = sound(dropChat(s, 'm1'));
    expect(names(s)).toEqual(['new', 'a.rs']);
    // Its document was on screen: New chat is.
    expect(s.active).toBe(NEW_TAB);
    expect(s.chatId).toBeNull();
    expect(dropChat(s, 'm1')).toBe(s);
    // A tab of the project on screen stays on screen.
    const at = sound(dropChat(withFiles('a.rs'), 'm1'));
    expect(at.active).toBe(file('a.rs').id);
    expect(at.recent).toEqual([file('a.rs').id, NEW_TAB]);
  });

  it('a chat that is not the open one only loses its documents', () => {
    let s = openTab(withFiles('a.rs'), doc('m9'));
    s = closeTabs(s, [doc('m9').id]);
    s = sound(dropChat(s, 'm9'));
    expect(s.chatId).toBe('m1');
    expect(s.closed).toEqual([]);
  });
});

describe('what is gone', () => {
  it('is known of the open tabs and the closed ones', () => {
    let s = openTab(showHead(emptyStrip(), 'm1'), doc('m2'));
    s = openTab(s, file('a.rs', 'p2'));
    s = openTab(s, file('b.rs', 'p3'));
    s = openTab(s, web(1));
    s = closeTabs(s, [file('b.rs', 'p3').id]);
    expect(strangers(s, { chats: ['m1', 'm2'], projects: ['p1', 'p2', 'p3'] })).toEqual({
      chats: [],
      projects: [],
    });
    expect(strangers(s, { chats: ['m9'], projects: [] })).toEqual({
      chats: ['m1', 'm2'],
      projects: ['p1', 'p2', 'p3'],
    });
    expect(strangers(emptyStrip(), { chats: [], projects: [] })).toEqual({ chats: [], projects: [] });
  });

  it('is forgotten among the closed ones, where that changes something', () => {
    const s = closeTabs(withFiles('a.rs', 'b.rs'), [file('a.rs').id, file('b.rs').id]);
    expect(forgetClosed(s, () => true)).toBe(s);
    expect(forgetClosed(s, (t) => t.title === 'a.rs').closed.map((t) => t.title)).toEqual(['a.rs']);
  });
});

describe('storage', () => {
  const known = { chats: new Set(['m1']), projects: new Set(['p1', 'p2']) };
  const round = (s: Strip) => restore(JSON.parse(JSON.stringify(storable(s))), known);

  it('comes back as it was, its project and its head too', () => {
    let s: Strip = { ...withFiles('a.rs'), projectId: 'p1' };
    s = openTab(s, git('p2'));
    s = openTab(s, html('docs/x.html'));
    s = openTab(s, doc('m1'));
    s = openTab(s, { ...file('b.rs'), reveal: { n: 1, line: 4 }, mode: 'preview' });
    s = activate(closeTabs(s, [file('a.rs').id]), gitId('p2'));
    const back = sound(round(s));
    expect(ids(back)).toEqual(ids(s));
    expect(back).toMatchObject({ projectId: 'p1', chatId: 'm1' });
    expect(back.active).toBe(gitId('p2'));
    expect(back.recent).toEqual(s.recent);
    expect(back.closed.map((t) => t.id)).toEqual([file('a.rs').id]);
    expect(tabsOf(back).at(-1)).toMatchObject({ mode: 'preview' });
    // The place a link asked for is not asked for again.
    expect(tabsOf(back).every((tab) => tab.reveal === undefined)).toBe(true);
    expect(tabsOf(back).find((t) => t.kind === 'doc')).toMatchObject({ title: 'Plan', chatId: 'm1' });
  });

  it('reads a tab an earlier version stored as a preview as a tab like any other', () => {
    const raw = JSON.parse(JSON.stringify(storable(withFiles('a.rs', 'b.rs')))) as {
      open: Record<string, unknown>[];
    };
    raw.open = raw.open.map((tab, i) => (i === 1 ? { ...tab, preview: true } : tab));
    const back = sound(restore(raw, known));
    expect(names(back)).toEqual(['chat', 'a.rs', 'b.rs']);
    expect(back.open.some((tab) => 'preview' in tab)).toBe(false);
  });

  it('keeps no web page and no temporary tab', () => {
    let s = openTab(withFiles('a.rs'), web(1));
    s = closeTabs(openTab(s, web(2)), ['browser:2']);
    s = activate(s, 'browser:1');
    const kept = storable(s);
    expect(kept.open.map((t) => t.id)).toEqual([file('a.rs').id]);
    expect(kept.closed).toEqual([]);
    expect(kept.active).toBe(file('a.rs').id);
    expect(kept.recent).not.toContain('browser:1');
    const temp = sound(round(showTemp(activate(withFiles('a.rs'), CHAT_TAB), 'inbox')));
    expect(ids(temp)).toEqual([CHAT_TAB, file('a.rs').id]);
    expect(temp.active).toBe(CHAT_TAB);
    // Stored by another build: dropped.
    expect(ids(restore({ open: [web(1)], active: 'browser:1', closed: [web(1)] }, known))).toEqual([NEW_TAB]);
  });

  it('leaves out a chat that is gone or archived, and tabs of unknown projects', () => {
    let s = openTab(showHead(emptyStrip(), 'm2'), doc('m2'));
    s = openTab(s, file('a.rs', 'p9'));
    s = openTab(s, git('p9'));
    s = openTab(s, file('b.rs'));
    s = activate(s, gitId('p9'));
    const back = sound(round(s));
    expect(ids(back)).toEqual([NEW_TAB, file('b.rs').id]);
    expect(back.active).toBe(NEW_TAB);
  });

  it('looks for a file of a chat that is gone in its project', () => {
    const scoped = (chat: string): TabRef => ({
      ...file('a.rs'),
      target: { ...target('a.rs'), scope: { kind: 'chat', id: chat } },
    });
    const at = (chat: string) => tabsOf(round(openTab(showHead(emptyStrip(), 'm1'), scoped(chat))))[1];
    expect(at('m1')?.target?.scope).toEqual({ kind: 'chat', id: 'm1' });
    expect(at('gone')?.target?.scope).toEqual({ kind: 'project', id: 'p1' });
  });

  it('keeps a file of a worktree by its scope', () => {
    const tree: TabRef = {
      ...file('a.rs'),
      target: { ...target('a.rs'), scope: { kind: 'worktree', id: 'wt1' } },
    };
    const back = tabsOf(round(openTab(showHead(emptyStrip(), 'm1'), tree)))[1];
    expect(back?.target?.scope).toEqual({ kind: 'worktree', id: 'wt1' });
  });

  it('keeps unsaved new files by their number', () => {
    const fresh: TabRef = { id: untitledId(3), kind: 'file', title: 'notes', projectId: P, untitled: 3 };
    const back = round(openTab(showHead(emptyStrip(), 'm1'), fresh));
    expect(tabsOf(back)[1]).toMatchObject({ id: untitledId(3), title: 'notes', untitled: 3 });
    expect(tabsOf(back)[1]?.target).toBeUndefined();
  });

  it('reads anything without failing', () => {
    for (const junk of [null, 7, 'x', [], {}, { open: 7, recent: 7, closed: 'x', chatId: 9, active: 1 }])
      expect(ids(sound(restore(junk, known)))).toEqual([NEW_TAB]);
    const back = restore(
      {
        chatId: 'm1',
        open: [
          { id: 'x', kind: 'nope' },
          { id: 'f', kind: 'file' },
          { id: 'chat', kind: 'chat', chatId: 'm1' },
          { id: 'inbox', kind: 'inbox' },
          { id: 'gitRepo:c:\\src|', kind: 'gitRepo', target: target('') },
          { id: 'git:p1', kind: 'git' },
          { id: 'doc:m1:../x', kind: 'doc', chatId: 'm1' },
          { id: 'file:untitled:1.5', kind: 'file', untitled: 1.5, projectId: 'p1' },
          { ...file('a.rs'), target: { scope: { kind: 'user', id: 'x' }, base: 'C:\\', path: 'x' } },
          7,
          null,
          // Two spellings, stored by a version that kept both.
          { ...file('docs/X.html'), id: 'file:one' },
          { ...file('docs/x.html'), id: 'file:two' },
        ],
        active: 'gone',
        recent: ['gone', 'chat', 'chat'],
      },
      known,
    );
    expect(ids(sound(back))).toEqual([CHAT_TAB, file('docs/x.html').id]);
    expect(back.active).toBe(CHAT_TAB);
  });

  it('brings back every tab it holds, and makes room as a full strip does', () => {
    const many = Array.from({ length: 70 }, (_, i) => file(`f${i}.rs`));
    const unsaved = file('f1.rs').id;
    const stored = { chatId: 'm1', open: [...many, git('p1'), html('x.html')], active: gitId('p1') };
    const back = sound(restore({ ...stored, closed: many }, known));
    expect(ids(back)).toHaveLength(73);
    expect(back.active).toBe(gitId('p1'));
    expect(back.closed).toEqual([]);
    const roomy = sound(makeRoom(back, (id) => id === unsaved, { last: true }));
    expect(ids(roomy)).toHaveLength(MAX_TABS);
    expect(roomy.active).toBe(gitId('p1'));
    expect(ids(roomy)).toEqual(expect.arrayContaining([unsaved, html('x.html').id]));
    expect(restore({ ...stored, open: [], closed: many }, known).closed).toHaveLength(MAX_CLOSED);
  });

  it('brings back a Git tab of each repository, and the project’s one with the repository it took', () => {
    const [own, web] = ['c:/src/p1/.git', 'c:/src/p1/web/.git'];
    const repoTab = (key: string): TabRef => ({
      id: gitId('p1', key),
      kind: 'git',
      title: 'web',
      projectId: 'p1',
      repo: key,
    });
    const back = restore(
      {
        chatId: 'm1',
        // The last names a repository its id does not: it is the project's own tab, there already.
        open: [{ ...git('p1'), repo: own }, repoTab(web), { ...repoTab('c:/x'), id: 'git:p1|y' }],
        active: gitId('p1', web),
      },
      known,
    );
    expect(back.open.map((t) => [t.id, t.repo, t.title])).toEqual([
      [gitId('p1'), own, ''],
      [`git:p1|${web}`, web, 'web'],
    ]);
    expect(back.active).toBe(gitId('p1', web));
  });

  it('reads a broken record without end', () => {
    const open = Array.from({ length: 5000 }, (_, i) => file(`f${i}.rs`));
    expect(ids(restore({ chatId: 'm1', open }, known)).length).toBeLessThan(1000);
  });
});

describe('the right panel', () => {
  it('shows beside chats, New chat, files, documents and Git; never beside a page or the Inbox', () => {
    const kinds = ['chat', 'new', 'inbox', 'file', 'doc', 'git', 'browser'] as const;
    expect(kinds.filter(hasPanels)).toEqual(['chat', 'new', 'file', 'doc', 'git']);
  });
});
