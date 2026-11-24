import { describe, expect, it } from 'vitest';
import { CHAT_TAB, targetId, type TabRef } from '$lib/layout/tabs';
import { LayoutStore, PANEL_WIDTH } from './layout.svelte';

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const file = (project: string, path: string): TabRef => {
  const target = { scope: { kind: 'project', id: project } as const, base: `C:\\src\\${project}`, path };
  return { id: targetId('file', target), kind: 'file', title: path, target };
};

describe('the layout store (W3-13 phase B)', () => {
  it('keeps one tab set per project and swaps it with the project', () => {
    const store = new LayoutStore(memory());
    store.use('p1');
    store.open(file('p1', 'a.rs'), { keep: true });
    store.use('p2');
    expect(store.set.tabs.map((t) => t.id)).toEqual([CHAT_TAB]);
    store.open(file('p2', 'b.rs'));
    store.use('p1');
    expect(store.set.tabs.map((t) => t.title)).toEqual(['', 'a.rs']);
    expect(store.active.title).toBe('a.rs');
    store.use('p2');
    expect(store.active.title).toBe('b.rs');
  });

  it('restores each project from storage, and never stores the no-project set', () => {
    const storage = memory();
    const first = new LayoutStore(storage);
    first.use('p1');
    first.open(file('p1', 'a.rs'), { keep: true });
    first.use(null);
    first.open(file('x', 'c.rs'), { keep: true });
    expect([...storage.map.keys()]).toEqual(['monolith.layout.tabs.p1']);
    const second = new LayoutStore(storage);
    second.use('p1');
    expect(second.set.tabs.map((t) => t.title)).toEqual(['', 'a.rs']);
  });

  it('the pinned chat tab follows the sidebar; a kept chat tab comes to the front instead', () => {
    const store = new LayoutStore(memory());
    store.use('p1');
    store.open(file('p1', 'a.rs'), { keep: true });
    store.followChat('m1');
    expect(store.pinnedChat).toBe('m1');
    expect(store.set.active).toBe(CHAT_TAB);
    store.openChatTab('m2');
    expect(store.set.active).toBe('chat:m2');
    store.activate(file('p1', 'a.rs').id);
    store.followChat('m2');
    expect(store.set.active).toBe('chat:m2');
    expect(store.pinnedChat).toBe('m1');
    store.followChat(null);
    expect(store.pinnedChat).toBeNull();
    expect(store.set.active).toBe(CHAT_TAB);
    expect(store.chatOf(store.set.tabs[1] as TabRef)).toBe('m2');
  });

  it('opening the pinned chat in a new tab only brings the pinned tab to the front', () => {
    const store = new LayoutStore(memory());
    store.use('p1');
    store.followChat('m1');
    store.openChatTab('m1');
    expect(store.set.tabs).toHaveLength(1);
  });

  it('keeps the panel per project and its width for the window, clamped', () => {
    const storage = memory();
    const store = new LayoutStore(storage);
    store.use('p1');
    store.patchPanel({ projectView: 'files', chatFolded: true, chatShare: 2 });
    store.use('p2');
    expect(store.panel.chatFolded).toBe(false);
    store.use('p1');
    expect(store.panel).toMatchObject({ chatFolded: true, chatShare: 0.85 });
    store.setPanelWidth(9000);
    expect(store.panelWidth).toBe(PANEL_WIDTH.max);
    expect(new LayoutStore(storage).panelWidth).toBe(PANEL_WIDTH.max);
  });

  it('keeps the bottom panel height per project', () => {
    const storage = memory();
    const store = new LayoutStore(storage);
    store.use('p1');
    store.setBottomHeight(300);
    store.use('p2');
    expect(store.bottomHeight).toBe(0);
    const again = new LayoutStore(storage);
    again.use('p1');
    expect(again.bottomHeight).toBe(300);
  });
});
