// Where the keys go when a tab comes on screen (docs/design/redesign/shell.md 2.9): into what takes
// them in its view, and nowhere while they are somewhere else.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '$lib/components/ui/dom';
import { layout } from '$lib/stores';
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
  layout.dropChat('c1');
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
