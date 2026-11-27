// The message box (docs/design/redesign/chat.md 2.9, 2.11): the keymap's Send and New line, an IME
// that keeps its keys, the `/` list that owns Esc whether it matches or not and closes when the box
// is left, Up that edits the last queued message, a focus request that is taken once, and files that
// cannot be attached.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $ as one, all, cleanup, press, settle, show } from '$lib/components/ui/dom';
import type { DraftAttachment } from '$lib/chat/composer';
import PromptBox from './PromptBox.svelte';

const box = () => one('textarea[aria-label="Message"]') as HTMLTextAreaElement;

function mount(over: Record<string, unknown> = {}) {
  const calls = {
    focused: vi.fn(),
    send: vi.fn(),
    input: vi.fn<(text: string) => void>(),
    edit: vi.fn(),
    problem: vi.fn<(text: string) => void>(),
    attach: vi.fn<(added: DraftAttachment[]) => void>(),
  };
  // The parent's draft: what the box shows follows it.
  const props = $state({
    value: (over.value as string | undefined) ?? '',
    files: [],
    placeholder: 'Reply…',
    label: 'Message',
    commands: { items: [{ name: 'review', description: 'Review the diff', argumentHint: null }] },
    queued: false,
    onInput: (text: string) => {
      props.value = text;
      calls.input(text);
    },
    onAttach: calls.attach,
    onRemoveFile: () => {},
    onProblem: calls.problem,
    onSend: calls.send,
    onEditQueued: calls.edit,
    onFocused: calls.focused,
    ...over,
  });
  show(PromptBox, props);
  return calls;
}

async function type(text: string): Promise<void> {
  const el = box();
  el.focus();
  el.value = text;
  el.setSelectionRange(text.length, text.length);
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await settle();
}

afterEach(cleanup);

describe('the message box', () => {
  it('sends with Enter, breaks a line with Shift+Enter, and leaves an IME its keys', async () => {
    const calls = mount({ value: 'Map the runtime' });
    box().focus();
    await press('Enter', { shiftKey: true });
    expect(calls.send).not.toHaveBeenCalled();
    expect(calls.input).toHaveBeenLastCalledWith('Map the runtime\n');
    await press('Enter', { isComposing: true });
    expect(calls.send).not.toHaveBeenCalled();
    await press('Enter');
    expect(calls.send).toHaveBeenCalledTimes(1);
  });

  it('opens the `/` list at the start of the text; Esc closes it, matches or not, and does nothing else', async () => {
    const calls = mount();
    await type('/zz');
    expect(document.querySelector('[data-slash-list]')).not.toBeNull();
    expect(document.body.textContent).toContain('Nothing matches');
    await press('Escape');
    expect(document.querySelector('[data-slash-list]')).toBeNull();
    // It stays closed while the word is the same; Esc again does nothing.
    await press('Escape');
    expect(document.querySelector('[data-slash-list]')).toBeNull();
    expect(calls.send).not.toHaveBeenCalled();
    // Another word opens it again.
    await type('/re');
    expect(all('[data-slash-list] [role="option"]').map((o) => o.textContent?.trim())).toEqual([
      expect.stringContaining('/review'),
    ]);
  });

  it('a pick from the `/` list writes the command and sends nothing', async () => {
    const calls = mount();
    await type('/rev');
    await press('Enter');
    expect(calls.input).toHaveBeenLastCalledWith('/review ');
    expect(calls.send).not.toHaveBeenCalled();
  });

  it('Up in an empty box edits the last queued message, never in a box with text', async () => {
    const empty = mount({ queued: true });
    box().focus();
    await press('ArrowUp');
    expect(empty.edit).toHaveBeenCalledTimes(1);
    await cleanup();
    const typed = mount({ queued: true, value: 'my next thought' });
    box().focus();
    await press('ArrowUp');
    expect(typed.edit).not.toHaveBeenCalled();
  });

  it('says why a file cannot be attached, one sentence, and attaches the others', async () => {
    const calls = mount();
    const input = one('input[type="file"]') as HTMLInputElement;
    const bmp = new File(['BM'], 'photo.bmp', { type: 'image/bmp' });
    const text = new File(['notes'], 'notes.md', { type: 'text/markdown' });
    Object.defineProperty(input, 'files', { value: [bmp, text], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(calls.problem).toHaveBeenCalledWith('photo.bmp: images, PDFs and text files only');
    expect(calls.attach).toHaveBeenCalledWith([expect.objectContaining({ name: 'notes.md' })]);
  });

  it('takes a focus request once: what is typed after it stays where it is typed', async () => {
    const calls = mount({ value: 'hello', focus: { caret: 2, n: 1 } });
    await settle();
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(2);
    expect(calls.focused).toHaveBeenCalledTimes(1);
    // Typing at the end: each key is the user's text, not a new request for the old place.
    for (const text of ['hello ', 'hello a', 'hello ab']) {
      await type(text);
      expect(box().selectionStart).toBe(text.length);
    }
    expect(calls.input).toHaveBeenLastCalledWith('hello ab');
    expect(calls.focused).toHaveBeenCalledTimes(1);
  });

  it('closes an open list when the focus leaves the box, and keeps it closed for that word', async () => {
    mount();
    const other = document.createElement('button');
    document.body.append(other);
    await type('/zz');
    expect(document.querySelector('[data-slash-list]')).not.toBeNull();
    other.focus();
    await settle();
    expect(document.querySelector('[data-slash-list]')).toBeNull();
    box().focus();
    await settle();
    expect(document.querySelector('[data-slash-list]')).toBeNull();
    await type('/re');
    expect(document.querySelector('[data-slash-list]')).not.toBeNull();
  });
});
