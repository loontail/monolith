// Where the keys go when a tab comes on screen: into what takes
// them in its view, and nowhere while they are somewhere else. What is typed while it comes goes
// into its draft.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '@monolith/design-system/dom';
import { app, layout, sessions } from '$lib/stores';
import { chat } from '$lib/testing';
import { focusInto, followTab, handInto, trackKeys } from './focus';

/** A view of the chat tab with this inside the chat's column, and the chat's tab in a strip. */
function chatView(inner: string, chatId = 'c1'): HTMLElement {
  const view = document.createElement('div');
  view.dataset.tabView = 'chat';
  view.innerHTML = `<div data-chat-view="${chatId}">${inner}</div>`;
  const strip = document.createElement('div');
  strip.dataset.tabStrip = '';
  strip.innerHTML = '<div role="tab" tabindex="0" data-tab-id="chat">chat</div>';
  document.body.append(strip, view);
  return view;
}

let stopKeys = () => {};
beforeEach(() => {
  layout.showChat('c1', 'p1');
  stopKeys = trackKeys();
});
afterEach(() => {
  stopKeys();
  // A look still on its way hears no more keys.
  focusInto('none')();
  layout.dropChat('c1');
  for (const id of ['c1', 'c2']) sessions.forget(id);
  sessions.home.editDraft('');
  document.body.replaceChildren();
});

describe('the keys of a chat that comes on screen', () => {
  it('go to its composer', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('textarea'));
  });

  it('go to the card that waits in the composer’s place', async () => {
    const view = chatView(
      '<div data-dock><section tabindex="-1" data-decision="permission"></section></div>',
    );
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('[data-decision]'));
  });

  it('go to the one button of the bar of a chat that takes no message', async () => {
    const view = chatView(
      '<div data-dock><div role="status" data-bar="archived"><button>Unarchive</button></div></div>',
    );
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('button'));
  });

  it('stay where they are when something has them', async () => {
    chatView('<div data-composer><textarea></textarea></div>');
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(other);
  });

  it('are handed over from the row that opened it', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    const row = document.createElement('button');
    document.body.append(row);
    row.focus();
    handInto('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('textarea'));
  });

  it('leave a view behind inert as if they were nowhere', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    const gone = document.createElement('div');
    gone.inert = true;
    gone.innerHTML = '<textarea></textarea>';
    document.body.append(gone);
    (gone.querySelector('textarea') as HTMLElement).focus();
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('[data-composer] textarea'));
  });

  it('follow a switch from the tab of the view that gave way, not from this tab', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    const strip = document.querySelector('[data-tab-strip]') as HTMLElement;
    strip.insertAdjacentHTML('beforeend', '<div role="tab" tabindex="-1" data-tab-id="git:p1">Git</div>');
    const own = strip.querySelector<HTMLElement>('[data-tab-id="chat"]') as HTMLElement;
    own.focus();
    followTab('chat');
    await settle();
    expect(document.activeElement).toBe(own);
    (strip.querySelector('[data-tab-id="git:p1"]') as HTMLElement).focus();
    followTab('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('textarea'));
  });

  it('follow a switch from another tab’s view, also once the page took them back', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    const other = document.createElement('div');
    other.dataset.tabView = 'git:p1';
    other.innerHTML = '<button>Fetch</button>';
    document.body.append(other);
    const fetch = other.querySelector('button') as HTMLElement;
    fetch.focus();
    // The view went off screen: the centre makes it inert, and its button lost the keys to the page.
    other.inert = true;
    fetch.blur();
    followTab('chat');
    await settle();
    expect(document.activeElement).toBe(view.querySelector('textarea'));
  });

  it('stay in the chat beside a page while the pages switch', async () => {
    const view = chatView('<div data-composer><textarea></textarea></div>');
    const box = view.querySelector('textarea') as HTMLElement;
    box.focus();
    // The chat stays on screen beside the page that came: not inert, it gave way to nothing.
    followTab('browser:2');
    await settle();
    expect(document.activeElement).toBe(box);
  });

  it('never go into the column of the chat on its way out', async () => {
    // The column of the chat that was on screen is still there while the new chat's comes.
    const view = chatView('<div data-composer><textarea></textarea></div>', 'old');
    focusInto('chat');
    await settle();
    expect(document.activeElement).toBe(document.body);
    view.insertAdjacentHTML(
      'beforeend',
      '<div data-chat-view="c1"><div data-dock><section tabindex="-1" data-decision="permission"></section></div></div>',
    );
    view.querySelector('[data-chat-view="old"]')?.remove();
    await new Promise((done) => setTimeout(done, 80));
    await settle();
    expect(document.activeElement).toBe(view.querySelector('[data-decision]'));
  });

  it('keep what is typed while the chat comes, in its draft, the caret after it once it is there', async () => {
    const view = chatView('', 'old');
    focusInto('chat');
    await settle();
    const type = (key: string, more: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const draft = () => sessions.get('c1')?.draft;
    expect([type('h'), type('é'), type('Backspace'), type('i'), type(' ')]).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(draft()).toBe('hi ');
    // A chord is the window's, and so is a key nothing was typed for.
    expect([type('k', { ctrlKey: true }), type('Enter'), type('Tab'), type('x', { altKey: true })]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    // AltGr, which types where a layout has it.
    const altGr = new KeyboardEvent('keydown', {
      key: '@',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(altGr, 'getModifierState', { value: (name: string) => name === 'AltGraph' });
    document.body.dispatchEvent(altGr);
    expect(draft()).toBe('hi @');
    // The chat's column comes with the draft in its composer: the keys go there, after what was typed.
    view.insertAdjacentHTML(
      'beforeend',
      '<div data-chat-view="c1"><div data-composer><textarea></textarea></div></div>',
    );
    const box = view.querySelector<HTMLTextAreaElement>(
      '[data-chat-view="c1"] textarea',
    ) as HTMLTextAreaElement;
    box.value = draft() ?? '';
    box.setSelectionRange(0, 0);
    await settle();
    expect([document.activeElement, box.selectionStart]).toEqual([box, 4]);
    // From then on nothing more is kept for it.
    box.blur();
    type('z');
    expect(draft()).toBe('hi @');
  });

  it('keep nothing that is typed where something has the keys, nor for an archived chat', async () => {
    chatView('', 'old');
    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    focusInto('chat');
    await settle();
    other.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    expect(sessions.get('c1')?.draft ?? '').toBe('');
    // An archived chat takes no message: its bar stands in its composer's place.
    other.remove();
    app.sessions = [chat('c1', 'p1', { archived: true })];
    try {
      focusInto('chat');
      await settle();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }),
      );
      expect(sessions.get('c1')?.draft ?? '').toBe('');
    } finally {
      app.sessions = [];
    }
  });

  it('keep nothing that is typed while a dialog is over the window', async () => {
    chatView('', 'old');
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    focusInto('chat');
    await settle();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    expect(sessions.get('c1')?.draft ?? '').toBe('');
    // Closing, it keeps nothing back.
    dialog.dataset.state = 'closed';
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }));
    expect(sessions.get('c1')?.draft).toBe('b');
  });

  it('keep what is typed while New chat comes in its draft', async () => {
    layout.showNew('p1');
    focusInto(layout.active.id);
    await settle();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true, cancelable: true }));
    expect(sessions.home.draft).toBe('go');
  });

  it('give way to a newer hand-over: what is typed goes where the last one goes', async () => {
    chatView('', 'old');
    const first = focusInto('chat');
    await settle();
    layout.showChat('c2', 'p1');
    focusInto('chat');
    await settle();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true }));
    expect([sessions.get('c1')?.draft ?? '', sessions.get('c2')?.draft]).toEqual(['', 'q']);
    first();
    layout.dropChat('c2');
  });

  it('leave them where nothing had them, and in a part that stays, such as the side bar', async () => {
    chatView('<div data-composer><textarea></textarea></div>');
    followTab('chat');
    await settle();
    expect(document.activeElement).toBe(document.body);
    const side = document.createElement('aside');
    side.innerHTML = '<button>Inbox</button>';
    document.body.append(side);
    const row = side.querySelector('button') as HTMLElement;
    row.focus();
    followTab('chat');
    await settle();
    expect(document.activeElement).toBe(row);
  });
});
