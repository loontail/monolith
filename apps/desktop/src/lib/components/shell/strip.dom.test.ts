// The tab strip: its tabs, the keys along it, closing, and its
// menus. Moving a tab and the sizes are scenes (scripts/ui/shell.mjs).

import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import { targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
import { app, layout, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { editorFocus } from '$lib/workspace/editorFocus.svelte';
import { files } from '$lib/workspace/files';
import TabStrip from './TabStrip.svelte';

const tabs = () => all('[role="tab"]');
const ids = () => tabs().map((el) => el.dataset.tabId);
const tab = (id: string) => {
  const el = tabs().find((t) => t.dataset.tabId === id);
  if (!el) throw new Error(`no tab ${id}`);
  return el;
};
const active = () => tabs().find((el) => el.getAttribute('aria-selected') === 'true')?.dataset.tabId;
const focused = () => (document.activeElement as HTMLElement | null)?.dataset.tabId;
const stops = () =>
  tabs()
    .filter((el) => el.tabIndex === 0)
    .map((el) => el.dataset.tabId);

const target = (path: string): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base: 'C:\\src\\p1',
  path,
});
const openFile = (path: string) =>
  layout.open({
    id: targetId('file', target(path)),
    kind: 'file',
    title: path.split('/').at(-1) ?? '',
    target: target(path),
  });
const A = targetId('file', target('a/lib.rs'));

beforeEach(async () => {
  app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
  app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' })];
  ui.openChat('c1', 'p1');
  layout.openGit('p1');
  openFile('a/lib.rs');
  layout.activate('chat');
  show(TabStrip, {});
  await settle();
});
afterEach(async () => {
  await cleanup();
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
  ui.unseen.clear();
});

describe('the strip', () => {
  it('has the head first, then the project’s documents as far from it as from each other, which scroll', async () => {
    // No line between them: the documents' row keeps the gap between two tabs inside it at its
    // start, which holds a plate's ring.
    const docs = $('[data-tab-docs]');
    expect(tab('chat').nextElementSibling).toBe(docs);
    expect(docs.classList).toContain('gap-1.5');
    expect(docs.classList).toContain('pl-1.5');
    // Its end keeps as much whichever tab is on screen: room for a plate's ring, and what follows the
    // row stays where it is as a document comes on screen. It scrolls sideways, under the app's bar.
    expect(docs.classList).toContain('pr-1.5');
    expect(docs.classList).toContain('overflow-x-auto');
    expect(docs.classList).toContain('overflow-y-hidden');
    expect(all('[data-tab-strip] .bg-line')).toHaveLength(0);
    expect(all('[data-tab-docs] [role="tab"]').map((el) => el.dataset.tabId)).toEqual(['git:p1', A]);
    // Every tab is of one weight, a plate 32 high in the middle of the row, its four corners round; a
    // document its whole name up to 240 px, the head, the chat's one title, up to 320 (as while it
    // is renamed).
    expect(['chat', 'git:p1', A].map((id) => tab(id).dataset.measure)).toEqual(['tab-head', 'tab', 'tab']);
    expect(tab('chat').classList).toContain('max-w-[min(320px,calc(100%-var(--docs-least,0px)))]');
    for (const id of ['git:p1', A]) expect(tab(id).classList).toContain('max-w-[240px]');
    for (const id of ['chat', 'git:p1', A]) {
      expect(tab(id).classList).toContain('font-medium');
      expect(tab(id).classList).toContain('h-8');
      expect(tab(id).classList).toContain('self-center');
      expect(tab(id).classList).toContain('rounded-md');
    }
    // The head gives way (what it keeps: below) once the documents' row, which scrolls, is at its
    // least; a document never. The strip fits the document on screen to its room.
    expect([tab('chat').classList.contains('shrink-0'), tab(A).classList.contains('shrink-0')]).toEqual([
      true,
      true,
    ]);
    expect($('[data-tab-strip]').style.getPropertyValue('--docs-least')).toBe('0px');
    layout.activate(A);
    await settle();
    // The head gives way first for the one on screen whole beside the fade before it: 112 px at
    // least (happy-dom lays nothing out), the row's room after a plate on each side, the fade.
    expect($('[data-tab-strip]').style.getPropertyValue('--docs-least')).toBe(`${112 + 6 + 24 + 6}px`);
    expect($('[data-tab-docs]').classList).toContain('shrink-[1000]');
    expect(tab(A).classList).toContain('shrink-0');
    expect(tab('git:p1').classList).toContain('shrink-0');
    expect($('[data-tab-docs]').style.minWidth).toBe('124px');
    layout.forceClose(['git:p1', A]);
    await settle();
    expect(all('[data-tab-docs]')).toHaveLength(0);
    expect(ids()).toEqual(['chat']);
  });

  it('draws the tab on screen as a plate on the frame, joined to no island, beside the side bar or not', async () => {
    // The look is the tab's own (Tab.svelte): the one on screen is a plate of the islands' tone.
    expect(tab('chat').getAttribute('aria-selected')).toBe('true');
    expect(tab(A).getAttribute('aria-selected')).toBe('false');
    expect(tab('chat').classList).toContain('tab');
    expect(tab('chat').hasAttribute('data-on')).toBe(true);
    expect(tab(A).hasAttribute('data-on')).toBe(false);
    // Nothing of it reaches under the row, nor does its row: no join, no ring of its own to draw.
    expect(tab('chat').querySelector('[data-tab-ring]')).toBeNull();
    expect($('[data-tab-docs]').classList).not.toContain('-mb-px');
    for (const side of [true, false]) {
      layout.setSideBar(side);
      await settle();
      expect(tab('chat').hasAttribute('data-flush')).toBe(false);
    }
    layout.setSideBar(true);
    await settle();
  });

  it('keeps no tab wider than what it shows: what each keeps where the room is short is no more', async () => {
    // The page lays a name out at 7 px a letter, a tab's own room beside it 48 px, with a close mark
    // 68; happy-dom lays nothing out.
    const own = (el: Element | null) => (el?.querySelector('[data-tab-close]') ? 68 : 48);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
      return new DOMRect(0, 0, 7 * (this.startContainer.textContent?.length ?? 0), 16);
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('[data-tab-name]'))
        return new DOMRect(0, 0, 300 - own(this.closest('[data-tab-id]')), 20);
      return new DOMRect(0, 0, this.matches('[data-tab-id]') ? 300 : 0, 32);
    });
    try {
      await cleanup();
      openFile('b.c');
      layout.activate('chat');
      show(TabStrip, {});
      await settle();
      const B = targetId('file', target('b.c'));
      const least = () => Object.fromEntries(tabs().map((el) => [el.dataset.tabId, el.style.minWidth]));
      // The chat's long title on screen: 120 of it; a document nothing of its own: it never shrinks.
      expect(least()).toEqual({ chat: '120px', 'git:p1': '0px', [A]: '0px', [B]: '0px' });
      // Behind a document on screen the head keeps 88; that one is as wide on screen as behind.
      layout.activate(B);
      await settle();
      expect(least()).toEqual({ chat: '88px', 'git:p1': '0px', [A]: '0px', [B]: '0px' });
      // New chat, all of whose name is 104: as wide on screen as behind a document.
      layout.showNew();
      await settle();
      expect(least().new).toBe('104px');
      layout.activate(A);
      await settle();
      expect(least().new).toBe('88px');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('measures a tab whose name changed in the next frame, not in the task that changed it', async () => {
    const measured = vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Range,
    ) {
      return new DOMRect(0, 0, 7 * (this.startContainer.textContent?.length ?? 0), 16);
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('[data-tab-name]')) return new DOMRect(0, 0, 252, 20);
      return new DOMRect(0, 0, this.matches('[data-tab-id]') ? 300 : 0, 32);
    });
    try {
      await settle();
      measured.mockClear();
      // The chat in the head gets a short title: the task that says so lays nothing out.
      app.sessions = [chat('c1', 'p1', { title: 'Map' })];
      await tick();
      expect(measured).not.toHaveBeenCalled();
      expect(tab('chat').style.minWidth).not.toBe('69px');
      // Its next frame measures it, before it is painted: all of its 21 px name and its own 48.
      await new Promise((frame) => requestAnimationFrame(frame));
      await tick();
      expect(measured).toHaveBeenCalled();
      expect(tab('chat').style.minWidth).toBe('69px');
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('a tab', () => {
  it('stands in its order, named with what its mark says', async () => {
    expect(ids()).toEqual(['chat', 'git:p1', A]);
    expect(tab('git:p1').getAttribute('aria-label')).toBe('Git: atlas');
    expect(tab(A).dataset.tip).toBe('C:\\src\\p1\\a\\lib.rs');
    expect(tab(A).getAttribute('aria-description')).toBe('C:\\src\\p1\\a\\lib.rs');
    // The head is the chat's icon and its title, which its tooltip is too; idle, without a mark.
    expect(tab('chat').dataset.tabHead).toBe('true');
    expect(tab('chat').getAttribute('aria-label')).toBe('Map the runtime');
    expect([tab('chat').dataset.tip, tab('chat').dataset.tipNote]).toEqual(['Map the runtime', undefined]);
    expect(tab('chat').hasAttribute('aria-description')).toBe(false);
    expect(tab('chat').querySelector('[data-tab-name]')?.textContent?.trim()).toBe('Map the runtime');
    expect(tab('chat').querySelector('svg.lucide-message-square')).not.toBeNull();
    expect(tab('chat').querySelector('[data-mark]')).toBeNull();
    expect(tab(A).dataset.tabHead).toBeUndefined();
    app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' }, 0, { openInteractions: 1 })];
    await settle();
    expect(tab('chat').getAttribute('aria-label')).toBe('Map the runtime, Needs you');
    expect([tab('chat').dataset.tip, tab('chat').dataset.tipNote]).toEqual(['Map the runtime', 'Needs you']);
    expect(tab('chat').dataset.tabMark).toBe('needsYou');
    // The mark stands in the icon's place.
    expect(tab('chat').querySelector('[data-mark="needsYou"]')).not.toBeNull();
    expect(tab('chat').querySelector('svg.lucide-message-square')).toBeNull();
    app.sessions = [chat('c1', 'p1', { status: { state: 'exited' }, title: 'x' }, 0, { interrupted: true })];
    await settle();
    expect(tab('chat').getAttribute('aria-label')).toBe('x, Interrupted: Monolith closed during its turn');
    expect(tab('chat').querySelector('[data-mark="failed"]')).not.toBeNull();
  });

  it('of a chat with a result not read is amber, as its tile, and says which it is', async () => {
    ui.unseen.add('c1');
    await settle();
    expect(tab('chat').dataset.tabMark).toBe('result');
    expect(tab('chat').querySelector('[data-mark]')?.getAttribute('data-mark')).toBe('needsYou');
    expect(tab('chat').getAttribute('aria-label')).toBe('Map the runtime, New result');
    expect(tab('chat').dataset.tipNote).toBe('New result');
  });

  it('of a chat a limit stopped is a quiet clock, not red, its name saying until when', async () => {
    const limitStop = { resetsAt: Date.now() + 2 * 60 * 60_000, window: 'five_hour' as const };
    app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' }, 0, { limitStop })];
    await settle();
    expect(tab('chat').dataset.tabMark).toBe('limit');
    expect(tab('chat').querySelector('svg.lucide-clock')).not.toBeNull();
    // Quiet: the secondary tone on the frame, the text's own on the tab on screen.
    const clock = tab('chat').querySelector('[data-mark="limit"]')?.classList;
    expect(clock?.contains(tab('chat').hasAttribute('data-on') ? 'text-fg' : 'text-muted')).toBe(true);
    expect(tab('chat').querySelector('[data-mark="failed"]')).toBeNull();
    expect(tab('chat').getAttribute('aria-label')).toMatch(/^Map the runtime, Stopped at its limit until /u);
    // A failure since is a failure: red again.
    app.sessions = [
      chat('c1', 'p1', { title: 'Map the runtime', status: { state: 'failed' } }, 0, { limitStop }),
    ];
    await settle();
    expect(tab('chat').dataset.tabMark).toBe('failed');
    expect(tab('chat').querySelector('[data-mark="failed"]')).not.toBeNull();
  });

  it('is activated by a click; a file is a tab like any other, its name never slanted', async () => {
    openFile('b.rs');
    layout.activate('chat');
    await settle();
    const b = targetId('file', target('b.rs'));
    expect(tab(b).querySelector('.italic')).toBeNull();
    await click(tab(b));
    expect(active()).toBe(b);
    expect(ids()).toEqual(['chat', 'git:p1', A, b]);
  });

  it('is gone to as the mouse’s button goes down, the keys on the tab, and its click does nothing more', async () => {
    const went = vi.spyOn(layout, 'activate');
    const pointer = (type: string, more: PointerEventInit = {}) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', ...more });
    const down = pointer('pointerdown');
    tab('git:p1').dispatchEvent(down);
    await settle();
    expect(active()).toBe('git:p1');
    expect(focused()).toBe('git:p1');
    expect(down.defaultPrevented).toBe(true);
    tab('git:p1').dispatchEvent(pointer('pointerup'));
    tab('git:p1').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(went).toHaveBeenCalledTimes(1);
    // A file's text takes the keys once it shows, as after a click.
    await click(tab(A));
    expect(active()).toBe(A);
    expect(editorFocus.take(A)).toBe(true);
    // Its close mark, a key held and a touch go on the click.
    went.mockClear();
    const close = tab('git:p1').querySelector('[data-tab-close]') as HTMLElement;
    close.dispatchEvent(pointer('pointerdown'));
    tab('git:p1').dispatchEvent(pointer('pointerdown', { ctrlKey: true }));
    tab('git:p1').dispatchEvent(pointer('pointerdown', { pointerType: 'touch' }));
    await settle();
    expect(went).not.toHaveBeenCalled();
    tab('git:p1').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(active()).toBe('git:p1');
    went.mockRestore();
  });

  it('pressed and dragged moves the tab it went to', async () => {
    const pointer = (type: string, x: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: x,
        clientY: 20,
      });
    tab(A).dispatchEvent(pointer('pointerdown', 300, 1));
    await settle();
    expect(active()).toBe(A);
    tab(A).dispatchEvent(pointer('pointermove', 330, 1));
    await settle();
    expect(all('[data-dragging]').map((el) => el.dataset.tabId)).toEqual([A]);
    tab(A).dispatchEvent(pointer('pointerup', 330, 0));
    await settle();
    expect(all('[data-dragging]')).toHaveLength(0);
  });

  it('of the chat renames it in place: F2, Enter saves, Esc keeps, the keys go back; a double click does not', async () => {
    const renamed = vi.spyOn(sessions, 'rename').mockResolvedValue(true);
    // The head by its id: it is no tab while it is renamed.
    const head = () => $('[data-tab-id="chat"]');
    const field = () => head().querySelector<HTMLInputElement>('[data-chat-title] input');
    head().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(field()).toBeNull();
    tab('chat').focus();
    await press('F2');
    // The title itself takes the caret, all of it selected, and the tab has room for it.
    expect(field()?.matches('[data-chat-title-field]')).toBe(true);
    expect(document.activeElement).toBe(field());
    expect([field()?.selectionStart, field()?.selectionEnd]).toEqual([0, 'Map the runtime'.length]);
    expect(head().classList).toContain('max-w-[320px]');
    expect(head().hasAttribute('data-tip')).toBe(false);
    // A tab's children are its name: the field stands in no tab, as a side bar's tile is no button
    // while it is renamed. It does not drag the window either, and it keeps the tab's look.
    expect([
      head().getAttribute('role'),
      head().hasAttribute('aria-selected'),
      head().hasAttribute('tabindex'),
    ]).toEqual([null, false, false]);
    expect(head().dataset.tauriDragRegion).toBe('false');
    expect(head().hasAttribute('data-on')).toBe(true);
    expect($('[data-tab-strip]').getAttribute('role')).toBe('tablist');
    await press('Escape');
    expect([field(), renamed.mock.calls]).toEqual([null, []]);
    expect([tab('chat').getAttribute('role'), tab('chat').getAttribute('aria-selected')]).toEqual([
      'tab',
      'true',
    ]);
    expect(tab('chat').hasAttribute('data-tauri-drag-region')).toBe(false);
    expect(tab('chat').querySelector('[data-chat-title]')?.textContent?.trim()).toBe('Map the runtime');
    // F2 on the tab: Enter saves, and the keys are on the tab again.
    tab('chat').focus();
    const f2 = await press('F2');
    expect(f2.defaultPrevented).toBe(true);
    const input = field();
    if (!input) throw new Error('no field');
    input.value = 'Map the session runtime';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    expect(renamed.mock.calls).toEqual([['c1', 'Map the session runtime']]);
    expect([field(), focused()]).toEqual([null, 'chat']);
    // Not while another tab shows.
    layout.activate(A);
    await settle();
    tab(A).focus();
    expect((await press('F2')).defaultPrevented).toBe(false);
    expect(field()).toBeNull();
  });

  it('renamed alone, the head leaves no list of tabs with none in it', async () => {
    layout.forceClose(layout.tabs.slice(1).map((t) => t.id));
    await settle();
    const strip = () => $('[data-tab-strip]');
    expect([strip().getAttribute('role'), tabs().length]).toEqual(['tablist', 1]);
    tab('chat').focus();
    await press('F2');
    expect([strip().getAttribute('role'), strip().hasAttribute('aria-label'), tabs().length]).toEqual([
      null,
      false,
      0,
    ]);
    await press('Escape');
    expect([strip().getAttribute('role'), tabs().length]).toEqual(['tablist', 1]);
  });

  it('closes by its mark, which every tab has at rest but the chat’s', async () => {
    expect(tab('chat').querySelector('[data-tab-close]')).toBeNull();
    const close = tab('git:p1').querySelector<HTMLElement>('[data-tab-close]');
    // For the pointer only: the tab is one control, which Delete closes.
    expect(close?.getAttribute('aria-hidden')).toBe('true');
    expect(close?.tabIndex).toBe(-1);
    expect(tab('git:p1').querySelector('button')).toBeNull();
    expect(tab('git:p1').getAttribute('aria-keyshortcuts')).toBe('Delete');
    expect(tab('chat').hasAttribute('aria-keyshortcuts')).toBe(false);
    // Shown on a tab that is not on screen too, in a room of its own after the name; quiet until
    // the pointer is over the tab or the tab shows.
    for (const id of ['git:p1', A]) {
      const mark = tab(id).querySelector('[data-tab-close]') as HTMLElement;
      expect([...mark.classList].filter((name) => name.includes('hidden'))).toEqual([]);
      expect(mark.previousElementSibling?.hasAttribute('data-tab-name')).toBe(true);
      expect(tab(id).classList).toContain('pr-1.5');
    }
    expect(tab('chat').classList).toContain('pr-2.5');
    expect(close?.classList).toContain('text-faint');
    expect(close?.classList).toContain('group-hover/tab:text-muted');
    expect(close?.classList).toContain('group-aria-selected/tab:text-muted');
    await click(close as HTMLElement);
    expect(ids()).toEqual(['chat', A]);
    // It closed without coming on screen first.
    expect(active()).toBe('chat');
  });

  it('closes by the middle button, the chat’s never', async () => {
    for (const id of ['git:p1', 'chat'])
      tab(id).dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await settle();
    expect(ids()).toEqual(['chat', A]);
  });

  it('pressed and let go beyond the strip, is not lifted by the pointer coming back over it', async () => {
    const pointer = (type: string, x: number, buttons: number) =>
      new PointerEvent(type, { bubbles: true, button: 0, buttons, isPrimary: true, clientX: x, clientY: 20 });
    tab(A).dispatchEvent(pointer('pointerdown', 300, 1));
    // Its button comes up under the strip, where the strip does not hear it.
    document.body.dispatchEvent(pointer('pointerup', 300, 0));
    tab('git:p1').dispatchEvent(pointer('pointermove', 100, 0));
    await settle();
    expect(all('[data-dragging]')).toHaveLength(0);
  });

  it('says that its file is not saved, and stays until the user has answered', async () => {
    layout.openUntitled('p1');
    const doc = files.open(layout.tabs.find((t) => t.id === 'file:untitled:1') as TabRef);
    if (!doc) throw new Error('no unsaved new file');
    // It holds text.
    doc.isDirty = true;
    await settle();
    const name = tab('file:untitled:1');
    expect(name.getAttribute('aria-label')).toBe('Untitled, Unsaved');
    expect(name.dataset.tabDirty).toBe('true');
    // The dot stands where the close mark does, on a tab that is not active too, until the pointer
    // is over the tab; a clean tab has its cross.
    const dot = (el: HTMLElement) => el.querySelector('[data-tab-dirty-mark] > span');
    expect(name.querySelector('[data-tab-dirty-mark]')).not.toBeNull();
    expect(dot(name)?.classList).toContain('group-hover/tab:hidden');
    layout.activate('chat');
    await settle();
    expect(name.querySelector('[data-tab-dirty-mark]')).not.toBeNull();
    expect(tab(A).querySelector('[data-tab-close]')?.hasAttribute('data-tab-dirty-mark')).toBe(false);
    expect(tab(A).querySelector('[data-tab-close] svg')).not.toBeNull();
    await click(name.querySelector('[data-tab-close]') as HTMLElement);
    await settle();
    expect(ids()).toContain('file:untitled:1');
    expect(files.prompt?.tabs.map((t) => t.id)).toEqual(['file:untitled:1']);
    await files.answer('cancel');
    expect(ids()).toContain('file:untitled:1');
    layout.close('file:untitled:1');
    await settle();
    await files.answer('discard');
    await settle();
    expect(ids()).not.toContain('file:untitled:1');
    expect(files.get('file:untitled:1')).toBeUndefined();
    expect(files.prompt).toBeNull();
  });

  it('is told apart from another file of its name by a folder', async () => {
    openFile('b/lib.rs');
    await settle();
    expect(tab(A).getAttribute('aria-label')).toBe('lib.rs a');
    expect(tab(targetId('file', target('b/lib.rs'))).getAttribute('aria-label')).toBe('lib.rs b');
  });
});

describe('the keys', () => {
  it('move along the strip, one tab stop, and activate', async () => {
    expect(stops()).toEqual(['chat']);
    tab('chat').focus();
    await press('ArrowRight');
    expect([focused(), active()]).toEqual(['git:p1', 'chat']);
    expect(stops()).toEqual(['git:p1']);
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(focused()).toBe(A);
    await press('Home');
    expect(focused()).toBe('chat');
    await press('End');
    await press('Enter');
    expect(active()).toBe(A);
    await press('ArrowLeft');
    await press(' ');
    expect(active()).toBe('git:p1');
  });

  it('close with Delete, and the focus goes to what comes on screen', async () => {
    tab('git:p1').focus();
    await press('Enter');
    await press('Delete');
    expect([ids(), active(), focused()]).toEqual([['chat', A], 'chat', 'chat']);
    await press('Delete');
    expect(ids()).toEqual(['chat', A]);
  });

  it('leave chords to the window', async () => {
    tab('chat').focus();
    const event = await press('ArrowRight', { ctrlKey: true });
    expect([event.defaultPrevented, focused()]).toEqual([false, 'chat']);
  });
});

describe('too many tabs', () => {
  it('fade the edge that has tabs beyond it', async () => {
    const list = $('[data-tab-docs]');
    Object.defineProperty(list, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(list, 'scrollWidth', { value: 900, configurable: true });
    // happy-dom lays nothing out, so it would keep the strip unscrolled.
    let scrolled = 0;
    Object.defineProperty(list, 'scrollLeft', {
      get: () => scrolled,
      set: (value: number) => (scrolled = value),
      configurable: true,
    });
    const fades = async (to: number) => {
      list.scrollLeft = to;
      list.dispatchEvent(new Event('scroll'));
      await settle();
      return (['l', 'r'] as const).filter((edge) =>
        [...list.classList].some((name) => name.startsWith(`mask-${edge}-from-`)),
      );
    };
    expect(await fades(0)).toEqual(['r']);
    expect(await fades(200)).toEqual(['l', 'r']);
    expect(await fades(600)).toEqual(['l']);
  });

  it('keep the document on screen in view at one place, also when "+N" changes their room', async () => {
    layout.activate(A);
    await settle();
    // The Git tab, then the long file on screen; "+2" is a little wider than "+1", so the room
    // depends on how many are out of view (a window about 1000 px wide).
    const list = $('[data-tab-docs]');
    const chip = () => document.querySelector('[data-tab-overflow]')?.textContent?.trim() ?? '';
    const room = () => (chip() === '+2' ? 220 : 222);
    let scrolled = 0;
    Object.defineProperties(list, {
      offsetLeft: { get: () => 0, configurable: true },
      clientWidth: { get: room, configurable: true },
      scrollWidth: { get: () => 286, configurable: true },
      // The browser keeps the scroll within what the room leaves.
      scrollLeft: {
        get: () => Math.min(scrolled, 286 - room()),
        set: (value: number) => (scrolled = Math.max(0, Math.min(value, 286 - room()))),
        configurable: true,
      },
    });
    for (const [id, left, width] of [
      [tabs()[1]?.dataset.tabId, 0, 84],
      [A, 86, 200],
    ] as const) {
      const el = tab(id ?? '');
      Object.defineProperty(el, 'offsetLeft', { get: () => left, configurable: true });
      Object.defineProperty(el, 'offsetWidth', { get: () => width, configurable: true });
    }
    const errors: unknown[] = [];
    const caught = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', caught);
    try {
      openFile('b/other.rs');
      layout.activate(A);
      await settle();
      layout.close(targetId('file', target('b/other.rs')));
      await settle();
    } finally {
      window.removeEventListener('error', caught);
    }
    expect(errors).toEqual([]);
    expect(chip()).toBe('+1');
    // Its end at the room's end: the whole tab shows, the Git tab beyond the left edge.
    expect(list.scrollLeft).toBe(64);
  });

  it('narrow the one on screen to a room narrower than it, a mark under the fade hidden', async () => {
    // A window at its narrowest: the room of the documents is 148 px, the long file is 200 px.
    const list = $('[data-tab-docs]');
    const fitted = () => list.style.getPropertyValue('--tab-fit');
    let room = 148;
    const width = () => (fitted() ? Number.parseFloat(fitted()) : 200);
    let scrolled = 0;
    // The row keeps the gap between two tabs at both its ends, room for a plate's ring.
    const whole = () => 6 + 90 + width() + 6;
    Object.defineProperties(list, {
      offsetLeft: { get: () => 0, configurable: true },
      clientWidth: { get: () => room, configurable: true },
      scrollWidth: { get: whole, configurable: true },
      scrollLeft: {
        get: () => scrolled,
        set: (value: number) => (scrolled = Math.max(0, Math.min(value, whole() - room))),
        configurable: true,
      },
    });
    for (const [id, left, size] of [
      ['git:p1', 6, () => 84],
      [A, 96, width],
    ] as const) {
      const el = tab(id);
      Object.defineProperty(el, 'offsetLeft', { get: () => left, configurable: true });
      Object.defineProperty(el, 'offsetWidth', { get: size, configurable: true });
      // The close mark: 8 px before the tab's end, 20 px wide.
      const close = el.querySelector('[data-tab-close]') as HTMLElement;
      Object.defineProperty(close, 'offsetLeft', { get: () => size() - 28, configurable: true });
      Object.defineProperty(close, 'offsetWidth', { get: () => 20, configurable: true });
    }
    const hidden = (id: string) => tab(id).querySelector('[data-tab-close]')?.classList.contains('invisible');
    const chip = () => document.querySelector('[data-tab-overflow]')?.textContent?.trim() ?? '';
    layout.activate(A);
    await settle();
    // The room less its joins and the fade on its left, where the Git tab is: whole, its right join
    // at the room's end.
    expect(fitted()).toBe('112px');
    expect(scrolled).toBe(96 + 112 + 6 - 148);
    expect(tab(A).className).toContain('max-w-(--tab-fit)');
    // The Git tab's mark is all of it that would show: it is not there to be pressed.
    expect([hidden('git:p1'), hidden(A)]).toEqual([true, false]);
    // "+1": the file on screen is in view.
    expect(chip()).toBe('+1');
    // The keys bring the Git tab into view; the file on screen keeps its fit.
    tab(A).focus();
    await press('ArrowLeft');
    expect(focused()).toBe('git:p1');
    expect([fitted(), scrolled]).toEqual(['112px', 0]);
    // Room enough again: its own width.
    room = 400;
    layout.activate('git:p1');
    await settle();
    layout.activate(A);
    await settle();
    expect(fitted()).toBe('');
    expect(hidden('git:p1')).toBe(false);
  });

  it('stay where the wheel took them when another tab changes its width', async () => {
    // Resizes come when the test says.
    const watching: { told: ResizeObserverCallback; seen: Set<Element> }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly seen = new Set<Element>();
        constructor(told: ResizeObserverCallback) {
          watching.push({ told, seen: this.seen });
        }
        observe(el: Element) {
          this.seen.add(el);
        }
        unobserve(el: Element) {
          this.seen.delete(el);
        }
        disconnect() {
          this.seen.clear();
        }
      },
    );
    try {
      await cleanup();
      layout.activate(A);
      show(TabStrip, {});
      await settle();
      const list = $('[data-tab-docs]');
      let scrolled = 0;
      Object.defineProperties(list, {
        offsetLeft: { get: () => 0, configurable: true },
        clientWidth: { get: () => 300, configurable: true },
        scrollWidth: { get: () => 900, configurable: true },
        scrollLeft: { get: () => scrolled, set: (value: number) => (scrolled = value), configurable: true },
      });
      const git = tab('git:p1');
      for (const [el, left] of [
        [git, 0],
        [tab(A), 86],
      ] as const) {
        Object.defineProperty(el, 'offsetLeft', { get: () => left, configurable: true });
        Object.defineProperty(el, 'offsetWidth', { get: () => 84, configurable: true });
      }
      const resized = (target: Element) => {
        const strip = watching.find((w) => w.seen.has(list));
        strip?.told([{ target } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      };
      // The wheel took the documents past the active one.
      list.dispatchEvent(new WheelEvent('wheel', { deltaY: 500, bubbles: true }));
      resized(git);
      expect(list.scrollLeft).toBe(500);
      // Their moving changed the count of "+N", and with it their room: they stay.
      resized(list);
      expect(list.scrollLeft).toBe(500);
      // The window got narrower: the active tab comes back in view.
      const bar = $('[data-tab-strip]').parentElement?.parentElement ?? list;
      expect(watching.some((w) => w.seen.has(bar) && w.seen.has(list))).toBe(true);
      resized(bar);
      expect(list.scrollLeft).toBeLessThanOrEqual(86);
      // Back where it shows, the strip follows it again as its own room changes.
      list.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true }));
      layout.activate('git:p1');
      await settle();
      layout.activate(A);
      await settle();
      list.scrollLeft = 500;
      resized(list);
      expect(list.scrollLeft).toBeLessThanOrEqual(86);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('are all listed in "+N", a file named whole, its folder giving way at its start', async () => {
    openFile('crates/runtime/src/session.rs');
    await settle();
    const list = $('[data-tab-docs]');
    Object.defineProperty(list, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(list, 'scrollWidth', { value: 900, configurable: true });
    let scrolled = 0;
    Object.defineProperty(list, 'scrollLeft', {
      get: () => scrolled,
      set: (value: number) => (scrolled = value),
      configurable: true,
    });
    list.scrollLeft = 200;
    list.dispatchEvent(new Event('scroll'));
    await settle();
    await click($('[data-tab-overflow]'));
    await settle();
    const row = all('[role="menuitemradio"]').find((el) => el.textContent?.includes('session.rs'));
    const [name, folder] = [...(row?.querySelectorAll<HTMLElement>('[data-cut-text]') ?? [])];
    expect([name?.textContent?.trim(), folder?.textContent?.trim()]).toEqual([
      'session.rs',
      'crates/runtime/src',
    ]);
    expect(folder?.className).toContain('[direction:rtl]');
    await press('Escape');
  });

  it('move sideways with the wheel; a sideways swipe scrolls them as it scrolls any row', () => {
    const list = $('[data-tab-docs]');
    let scrolled = 0;
    Object.defineProperty(list, 'scrollLeft', {
      get: () => scrolled,
      set: (value: number) => (scrolled = value),
      configurable: true,
    });
    const wheel = (deltaX: number, deltaY: number) => {
      const event = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true });
      list.dispatchEvent(event);
      return [scrolled, event.defaultPrevented];
    };
    expect(wheel(0, 120)).toEqual([120, true]);
    expect(wheel(3, -40)).toEqual([80, true]);
    expect(wheel(-80, 4)).toEqual([80, false]);
  });
});

describe('the temporary tab', () => {
  it('stands last with a close mark, and goes with the next one', async () => {
    layout.showInbox();
    await settle();
    expect([ids().at(-1), active()]).toEqual(['inbox', 'inbox']);
    expect(tab('inbox').dataset.tip).toBeUndefined();
    await click(tab('inbox').querySelector('[data-tab-close]') as HTMLElement);
    expect([ids(), active()]).toEqual([['chat', 'git:p1', A], 'chat']);
    layout.showInbox();
    await settle();
    await click(tab(A));
    expect(ids()).toEqual(['chat', 'git:p1', A]);
  });

  it('is not New chat, which heads the project’s tabs as the chat does and never closes', async () => {
    layout.activate(A);
    layout.showNew();
    await settle();
    expect(ids()).toEqual(['new', 'git:p1', A]);
    // The chat's icon with a plus and its name, also behind a document; no close mark.
    expect(tab('new').dataset.measure).toBe('tab-head');
    expect([tab('new').getAttribute('aria-label'), tab('new').dataset.tip]).toEqual(['New chat', 'New chat']);
    expect(tab('new').querySelector('svg.lucide-message-square-plus')).not.toBeNull();
    expect(tab('new').querySelector('[data-tab-name]')?.textContent?.trim()).toBe('New chat');
    layout.activate(A);
    await settle();
    expect(tab('new').querySelector('[data-tab-close]')).toBeNull();
    expect(tab('new').classList).toContain('pr-2.5');
    expect(layout.closable('new')).toBe(false);
    // Neither Delete nor the middle button closes it.
    tab('new').focus();
    await press('Delete');
    tab('new').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await settle();
    expect(ids()).toEqual(['new', 'git:p1', A]);
  });

  it('is the first one while no chat is open, without a close mark', async () => {
    layout.dropChat('c1');
    await settle();
    expect(ids()[0]).toBe('new');
    expect(tab('new').querySelector('[data-tab-close]')).toBeNull();
    expect(tab('new').classList).toContain('pr-2.5');
  });
});

describe('the menu of a right click', () => {
  const rightClick = async (id: string) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
    tab(id).dispatchEvent(event);
    await settle();
    return event;
  };
  const words = () => all('[role="menuitem"]').map((el) => el.textContent?.trim());

  it('closes this tab, others, and those to the right; a file has its path', async () => {
    await rightClick('git:p1');
    expect(words()).toEqual(['Close', 'Close others', 'Close to the right']);
    await press('Escape');
    await rightClick(A);
    expect(words()).toEqual(['Close', 'Close others', 'Close to the right', 'Copy path']);
    await click(all('[role="menuitem"]')[1] as HTMLElement);
    expect(ids()).toEqual(['chat', A]);
  });

  it('is not there for the chat', async () => {
    const event = await rightClick('chat');
    expect(event.defaultPrevented).toBe(true);
    expect(all('[role="menu"]')).toEqual([]);
  });
});

it('every tab keeps the window from being dragged', () => {
  // Tauri's `deep` drag region leaves out what has a role of its own.
  for (const el of tabs()) expect(el.getAttribute('role')).toBe('tab');
  expect($('[role="tablist"]').getAttribute('aria-label')).toBe('Open tabs');
});
