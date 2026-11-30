// Copy (`CopyButton`): what goes on the clipboard, and what the button says of it where it is.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, settle, show } from './dom';
import Copies from './fixtures/Copies.svelte';

let written: string[] = [];
let refuse = false;
let seen: string[] = [];
const log = (what: string) => void seen.push(what);

const button = (form: string) => $(`[data-copy="${form}"]`);
/** The tooltip that is open, or null. */
const tooltip = () =>
  document.querySelector('[role="tooltip"][data-state="open"]')?.textContent.trim() ?? null;
/** What the button's live region says. */
const said = (form: string) => button(form).nextElementSibling?.textContent.trim();
const checked = (form: string) => button(form).querySelector('svg.lucide-check') !== null;
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
  written = [];
  refuse = false;
  seen = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: (text: string) =>
        refuse
          ? Promise.reject(new DOMException('Document is not focused.'))
          : Promise.resolve(void written.push(text)),
    },
  });
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

describe('a Copy', () => {
  it('copies its text and says so at itself: a check, "Copied" and a word for a screen reader', async () => {
    show(Copies, { log });
    const copy = button('icon');
    expect(copy.getAttribute('aria-label')).toBe('Copy command');
    expect(copy.getAttribute('data-tip')).toBe('Copy command');
    expect(checked('icon')).toBe(false);
    // The pointer is elsewhere: the tooltip opens at the button all the same.
    await click(copy);
    expect(written).toEqual(['cargo test']);
    expect(tooltip()).toBe('Copied');
    expect(checked('icon')).toBe(true);
    expect(said('icon')).toBe('Copied');
    expect(button('icon').nextElementSibling?.getAttribute('role')).toBe('status');
    // Its name stays what it does.
    expect(copy.getAttribute('aria-label')).toBe('Copy command');
    await later(1550);
    await settle();
    expect(tooltip()).toBeNull();
    expect(checked('icon')).toBe(false);
    expect(said('icon')).toBe('');
  });

  it('after a key as after a click', async () => {
    show(Copies, { log });
    button('icon').focus();
    // Enter and Space on a button are its click, with no pointer.
    button('icon').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await settle();
    expect(written).toEqual(['cargo test']);
    expect(tooltip()).toBe('Copied');
  });

  it('says the clipboard could not be used where it refused, and shows no check', async () => {
    show(Copies, { log });
    refuse = true;
    await click(button('words'));
    expect(written).toEqual([]);
    expect(tooltip()).toBe('The clipboard could not be used.');
    expect(said('words')).toBe('The clipboard could not be used.');
    expect(checked('words')).toBe(false);
  });

  it('has its words, or shows the value it copies, which names it', async () => {
    show(Copies, { log });
    expect(button('words').textContent.trim()).toBe('Copy');
    await click(button('words'));
    expect(written).toEqual(['all of the log']);
    expect(checked('words')).toBe(true);

    const value = button('value');
    expect(value.textContent.trim()).toBe('9f3c2a1');
    expect(value.getAttribute('aria-label')).toBeNull();
    expect(value.getAttribute('aria-description')).toBe('Copy the hash');
    // Its mark after the value is a Copy icon, a check for a moment after the click.
    expect(value.querySelector('svg.lucide-copy')).not.toBeNull();
    await click(value);
    expect(written).toEqual(['all of the log', '9f3c2a1d']);
    expect(tooltip()).toBe('Copied');
    expect(checked('value')).toBe(true);
    expect(said('value')).toBe('Copied');
    await later(1550);
    await settle();
    expect(checked('value')).toBe(false);
  });

  it('runs a copy of what is no text, and says what came of it', async () => {
    let took = true;
    show(Copies, { log, picture: () => Promise.resolve(took) });
    await click(button('picture'));
    expect(tooltip()).toBe('Copied');
    took = false;
    await click(button('picture'));
    expect(tooltip()).toBe('The clipboard could not be used.');
    expect(written).toEqual([]);
  });

  it('says nothing where there was nothing to copy: its caller said why', async () => {
    show(Copies, { log });
    await click(button('nothing'));
    expect(seen).toEqual(['asked']);
    expect(written).toEqual([]);
    expect(tooltip()).toBeNull();
    expect(said('nothing')).toBe('');
  });
});
