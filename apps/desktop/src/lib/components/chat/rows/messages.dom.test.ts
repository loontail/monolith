// The line under a message in the page: Copy and Fork are made when the pointer or the keys first
// come to their message, and stay; under the chat's last message they stand from the start.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { TextItem } from '$lib/chat/timeline.svelte';
import { $, cleanup, settle, show } from '$lib/components/ui/dom';
import AnswerMessage from './AnswerMessage.svelte';

afterEach(async () => {
  await cleanup();
});

const answer = () => {
  const item = new TextItem('t:m1:0', null, 1);
  item.text = 'Here it is';
  item.streaming = false;
  return item;
};
const mount = (props: Record<string, unknown>): void =>
  show(AnswerMessage as unknown as Component<Record<string, unknown>>, props);

describe('Copy and Fork under a message', () => {
  it('come with the keys or the pointer, and stay', async () => {
    mount({ item: answer(), tokens: 12, onFork: () => {} });
    await settle();
    expect(document.querySelector('[data-message-copy]')).toBeNull();
    // Alt+Up brings the keys to the message: its buttons are there for Tab.
    $('[data-message]').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settle();
    expect(document.querySelector('[data-message-copy]')).not.toBeNull();
    expect(document.querySelector('[data-message-fork]')).not.toBeNull();
    await cleanup();
    mount({ item: answer(), tokens: 12 });
    await settle();
    $('[data-message-group]').dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect(document.querySelector('[data-message-copy]')).not.toBeNull();
  });

  it('stand under the chat’s last message from the start', async () => {
    mount({ item: answer(), tokens: 12, last: true, onFork: () => {} });
    await settle();
    expect($('[data-message-actions]').dataset.messageActions).toBe('always');
    expect(document.querySelector('[data-message-copy]')).not.toBeNull();
  });
});
