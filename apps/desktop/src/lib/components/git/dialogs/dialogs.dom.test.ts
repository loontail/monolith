// The dialogs of one field (docs/design/redesign/git.md 2.9): Rename opens on the name as it is, without
// saying it is taken; another name that is taken says so, and Rename waits for a new one.

import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, settle, show } from '../../ui/dom';
import TextDialog from './TextDialog.svelte';

afterEach(cleanup);

const TAKEN = ['origin', 'upstream'];
const rename = (value: string) =>
  show(TextDialog, {
    open: true,
    title: 'Rename origin',
    label: 'Name',
    value,
    problem: (text: string) => (TAKEN.includes(text) ? 'There is already a remote with this name' : null),
    action: 'Rename',
    onsubmit: () => {},
    onclose: () => {},
  });

const action = () => {
  const button = all('button').find((b) => b.textContent?.trim() === 'Rename');
  if (!button) throw new Error('no Rename');
  return button as HTMLButtonElement;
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
    expect(action().disabled).toBe(true);
  });

  it('says so for another name that is taken, and takes a free one', async () => {
    rename('origin');
    await settle();
    await type('upstream');
    expect(document.body.textContent).toContain('There is already a remote with this name');
    expect(action().disabled).toBe(true);
    await type('mirror');
    expect(document.body.textContent).not.toContain('There is already');
    expect(action().disabled).toBe(false);
  });
});
