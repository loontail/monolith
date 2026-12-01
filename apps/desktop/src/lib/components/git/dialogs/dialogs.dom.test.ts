// The dialogs of one field: Rename opens on the name as it is, without
// saying it is taken, its tooltip saying what it waits for (the foot says nothing); another name
// that is taken says so, and Rename waits for a new one.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, settle } from '../../ui/dom';
import TextDialog from './TextDialog.svelte';

let shown: ReturnType<typeof mount> | null = null;
afterEach(async () => {
  if (shown) await unmount(shown);
  shown = null;
  await cleanup();
});

const TAKEN = ['origin', 'upstream'];
function rename(value: string) {
  shown = mount(TextDialog, {
    target: document.body,
    props: {
      open: true,
      title: 'Rename origin',
      label: 'Name',
      value,
      problem: (text: string) => (TAKEN.includes(text) ? 'There is already a remote with this name' : null),
      action: 'Rename',
      waits: 'Type a new name',
      onsubmit: () => {},
      onclose: () => {},
    },
  });
  flushSync();
}

const off = (button: HTMLButtonElement) => button.getAttribute('aria-disabled') === 'true' || button.disabled;

const action = () => {
  const button = all('button').find((b) => b.textContent?.trim().startsWith('Rename'));
  if (!button) throw new Error('no Rename');
  return button as HTMLButtonElement;
};

/** What the action says it waits for: its tooltip; the foot has no words of it. */
const why = () => {
  expect(all('[data-dialog-why]')).toEqual([]);
  return action().getAttribute('data-tip');
};

async function type(text: string) {
  const field = $('[role="dialog"] input') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('a rename', () => {
  it('opens on its own name with no error, and Rename off', async () => {
    rename('origin');
    await settle();
    expect(document.body.textContent).not.toContain('There is already');
    expect($('[role="dialog"] input').getAttribute('aria-invalid')).not.toBe('true');
    expect(off(action())).toBe(true);
    expect(why()).toBe('Type a new name');
  });

  it('says so for another name that is taken, and takes a free one', async () => {
    rename('origin');
    await settle();
    await type('upstream');
    expect(document.body.textContent).toContain('There is already a remote with this name');
    // The error says it: the foot does not say it again.
    expect(off(action())).toBe(true);
    expect(why()).toBe(null);
    await type('mirror');
    expect(document.body.textContent).not.toContain('There is already');
    expect(off(action())).toBe(false);
    expect(action().textContent?.replace(/\s+/gu, ' ').trim()).toBe('Rename Enter');
  });
});
