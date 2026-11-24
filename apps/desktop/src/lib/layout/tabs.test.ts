import { describe, expect, it } from 'vitest';
import {
  activate,
  CHAT_TAB,
  closeOthers,
  closeTab,
  closeToRight,
  emptySet,
  keepTab,
  MAX_TABS,
  moveTab,
  neighbour,
  openTab,
  reopenClosed,
  restoreSet,
  storable,
  targetId,
  type TabRef,
  type TabSet,
  type TabTarget,
} from './tabs';

const scope = { kind: 'project', id: 'p1' } as const;
const target = (path: string): TabTarget => ({ scope, base: 'C:\\src\\app', path });
const file = (path: string): TabRef => ({
  id: targetId('file', target(path)),
  kind: 'file',
  title: path.split('/').pop() ?? path,
  target: target(path),
});
const ids = (set: TabSet) => set.tabs.map((t) => t.id);
const titles = (set: TabSet) =>
  set.tabs.map((t) => (t.kind === 'chat' ? `chat${t.chatId ? `:${t.chatId}` : ''}` : t.title));

describe('tab sets (W3-13 phase B)', () => {
  it('starts with the pinned chat tab alone', () => {
    const set = emptySet();
    expect(ids(set)).toEqual([CHAT_TAB]);
    expect(set.active).toBe(CHAT_TAB);
  });

  it('a preview replaces the last preview in place; a kept tab stays', () => {
    let set = openTab(emptySet(), file('src/a.rs'));
    expect(titles(set)).toEqual(['chat', 'a.rs']);
    expect(set.tabs[1]?.preview).toBe(true);
    set = openTab(set, file('src/b.rs'));
    expect(titles(set)).toEqual(['chat', 'b.rs']);
    set = openTab(set, file('src/c.rs'), { keep: true });
    expect(titles(set)).toEqual(['chat', 'b.rs', 'c.rs']);
    set = openTab(set, file('src/d.rs'));
    expect(titles(set)).toEqual(['chat', 'd.rs', 'c.rs']);
    expect(set.active).toBe(file('src/d.rs').id);
  });

  it('opening an open tab activates it, keeps it when asked and takes the new line', () => {
    let set = openTab(emptySet(), file('a.rs'));
    set = activate(set, CHAT_TAB);
    set = openTab(set, { ...file('a.rs'), line: 21 }, { keep: true });
    expect(set.tabs).toHaveLength(2);
    expect(set.tabs[1]).toMatchObject({ preview: false, line: 21 });
    expect(set.active).toBe(file('a.rs').id);
    expect(keepTab(openTab(emptySet(), file('x.rs')), file('x.rs').id).tabs[1]?.preview).toBe(false);
  });

  it('a kept tab opens right after the active one; chats stay in front', () => {
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    set = openTab(set, file('b.rs'), { keep: true });
    set = activate(set, file('a.rs').id);
    set = openTab(set, file('c.rs'), { keep: true });
    expect(titles(set)).toEqual(['chat', 'a.rs', 'c.rs', 'b.rs']);
    set = openTab(set, { id: 'chat:m2', kind: 'chat', title: '', chatId: 'm2' });
    expect(titles(set)).toEqual(['chat', 'chat:m2', 'a.rs', 'c.rs', 'b.rs']);
  });

  it('a background open does not switch', () => {
    const set = openTab(emptySet(), file('a.rs'), { keep: true, background: true });
    expect(set.active).toBe(CHAT_TAB);
    expect(ids(set)).toHaveLength(2);
  });

  it('the pinned chat tab never closes, alone or with others', () => {
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    expect(closeTab(set, CHAT_TAB)).toBe(set);
    set = closeOthers(set, file('a.rs').id);
    expect(ids(set)).toEqual([CHAT_TAB, file('a.rs').id]);
    set = closeOthers(set, CHAT_TAB);
    expect(ids(set)).toEqual([CHAT_TAB]);
  });

  it('closing the active tab hands over to the most recent one', () => {
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    set = openTab(set, file('b.rs'), { keep: true });
    set = activate(set, file('a.rs').id);
    set = activate(set, file('b.rs').id);
    set = closeTab(set, file('b.rs').id);
    expect(set.active).toBe(file('a.rs').id);
    set = closeTab(set, file('a.rs').id);
    expect(set.active).toBe(CHAT_TAB);
  });

  it('close to the right, and reopen the last closed', () => {
    let set = emptySet();
    for (const p of ['a.rs', 'b.rs', 'c.rs']) set = openTab(set, file(p), { keep: true });
    set = closeToRight(set, file('a.rs').id);
    expect(titles(set)).toEqual(['chat', 'a.rs']);
    // A batch closes left to right, so its rightmost tab comes back first.
    set = reopenClosed(set);
    expect(titles(set)).toContain('c.rs');
    expect(set.closed.map((t) => t.title)).toEqual(['b.rs']);
    expect(reopenClosed(reopenClosed(reopenClosed(set))).closed).toEqual([]);
  });

  it('cycles in most-recent order and in strip order', () => {
    let set = emptySet();
    for (const p of ['a.rs', 'b.rs']) set = openTab(set, file(p), { keep: true });
    // recent: b, a, chat; strip: chat, a, b
    expect(neighbour(set, 1, 'recent')).toBe(file('a.rs').id);
    expect(neighbour(set, 1, 'strip')).toBe(CHAT_TAB);
    expect(neighbour(set, -1, 'strip')).toBe(file('a.rs').id);
    expect(neighbour(emptySet(), 1, 'recent')).toBe(CHAT_TAB);
  });

  it('moves tabs but never the pinned chat tab, and never a file in front of a chat', () => {
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    set = openTab(set, file('b.rs'), { keep: true });
    set = moveTab(set, file('b.rs').id, 0);
    expect(titles(set)).toEqual(['chat', 'b.rs', 'a.rs']);
    expect(moveTab(set, CHAT_TAB, 2)).toBe(set);
  });

  it('a full set drops its least recent tab', () => {
    let set = emptySet();
    for (let i = 0; i < MAX_TABS + 5; i++) set = openTab(set, file(`f${i}.rs`), { keep: true });
    expect(set.tabs.length).toBeLessThanOrEqual(MAX_TABS);
    expect(set.tabs[0]?.id).toBe(CHAT_TAB);
  });

  it('restores from storage: the chat tab first, junk dropped, the active one kept', () => {
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    set = openTab(set, { id: 'chat:m2', kind: 'chat', title: '', chatId: 'm2' });
    set = openTab(set, file('b.rs'));
    const back = restoreSet(JSON.parse(JSON.stringify(set)));
    expect(titles(back)).toEqual(titles(set));
    expect(back.active).toBe(set.active);
    const junk = restoreSet({
      tabs: [{ id: 'x', kind: 'nope' }, { id: 'f', kind: 'file' }, 7, { id: 'chat:z', kind: 'chat' }],
      active: 'gone',
    });
    expect(ids(junk)).toEqual([CHAT_TAB]);
    expect(junk.active).toBe(CHAT_TAB);
    expect(ids(restoreSet(null))).toEqual([CHAT_TAB]);
  });
});

describe('browser tabs in storage (W4-08b)', () => {
  it('keeps no web tab, and an HTML file as a file', () => {
    const web: TabRef = { id: 'browser:1', kind: 'browser', title: '' };
    const page: TabRef = {
      ...file('docs/x.html'),
      id: targetId('browser', target('docs/x.html')),
      kind: 'browser',
    };
    let set = openTab(emptySet(), file('a.rs'), { keep: true });
    set = openTab(set, page, { keep: true });
    set = openTab(set, { ...web, id: 'browser:2' }, { keep: true });
    set = closeTab(set, 'browser:2');
    set = openTab(set, web, { keep: true });
    expect(set.active).toBe('browser:1');
    const kept = storable(set);
    expect(kept.tabs.map((t) => t.kind)).toEqual(['chat', 'file', 'browser']);
    expect(kept.closed).toEqual([]);
    expect(kept.recent).not.toContain('browser:1');
    expect(kept.active).toBe(page.id);
    expect(restoreSet(JSON.parse(JSON.stringify(kept)))).toEqual({ ...kept, tabs: expect.any(Array) });
    // Stored by an older build: dropped.
    expect(ids(restoreSet({ tabs: [web], active: web.id, recent: [web.id], closed: [web] }))).toEqual([
      CHAT_TAB,
    ]);
    // Nothing to leave out: the same set.
    const plain = openTab(emptySet(), file('a.rs'));
    expect(storable(plain)).toBe(plain);
  });
});
