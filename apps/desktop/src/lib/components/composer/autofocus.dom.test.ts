// The message box takes the focus when it comes, and only then: never from a modal window or dialog
// over it, and never again because of what a focus handler read while it moved (a tooltip's state).

import { afterEach, describe, expect, it } from 'vitest';
import { notices } from '$lib/stores';
import { cleanup, settle, show } from '@monolith/design-system/dom';
import PromptBox from './PromptBox.svelte';

const props = {
  value: '',
  files: [],
  placeholder: 'Message',
  label: 'Message to Claude Code',
  autofocus: true,
  onInput: () => undefined,
  onAttach: () => undefined,
  onRemoveFile: () => undefined,
  onProblem: () => undefined,
  onSend: () => undefined,
};
const box = () => document.querySelector('textarea');

afterEach(async () => {
  for (const notice of notices.items) notices.dismiss(notice.id);
  await cleanup();
});

describe('the message box', () => {
  it('takes the focus when it comes', async () => {
    show(PromptBox, props);
    await settle();
    expect(document.activeElement).toBe(box());
  });

  it('leaves the focus where a modal window has it', async () => {
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    const inside = document.createElement('button');
    modal.append(inside);
    document.body.append(modal);
    inside.focus();
    show(PromptBox, props);
    await settle();
    expect(document.activeElement).toBe(inside);
  });

  it('does not take it again when what a focus handler read changes', async () => {
    // A handler that reads state while the box takes the focus, as the tooltips' do.
    const read = () => void notices.items.length;
    document.addEventListener('focusin', read);
    try {
      show(PromptBox, props);
      await settle();
      expect(document.activeElement).toBe(box());
      const other = document.createElement('button');
      document.body.append(other);
      other.focus();
      notices.push('info', 'something');
      await settle();
      expect(document.activeElement).toBe(other);
    } finally {
      document.removeEventListener('focusin', read);
    }
  });
});
