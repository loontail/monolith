// A name renamed in place: the whole name selected, the caret at its start so a long one stays where
// its label stood, and it is drawn as the text it stands in.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from './dom';
import { inlinePlace } from './inline';
import InlineInput from './InlineInput.svelte';

afterEach(cleanup);

describe('the inline input', () => {
  it('takes the focus as it comes, the whole name selected and the caret at its start', async () => {
    show(InlineInput, { value: 'Release notes', 'aria-label': 'Title' });
    await settle();
    const field = $('[data-inline-input]') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([0, 13, 'backward']);
  });

  it('opens a text longer than its place at its start, and keeps the end in view while typed there', async () => {
    Object.defineProperty(HTMLInputElement.prototype, 'scrollWidth', { configurable: true, get: () => 480 });
    try {
      show(InlineInput, { value: 'A title much longer than its tile', 'aria-label': 'Title' });
      await settle();
      const field = $('[data-inline-input]') as HTMLInputElement;
      expect(field.scrollLeft).toBe(0);
      field.value += '!';
      field.setSelectionRange(field.value.length, field.value.length);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      expect(field.scrollLeft).toBe(480);
      // A caret inside the text is the field's own to keep in view.
      field.scrollLeft = 0;
      field.setSelectionRange(2, 2);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      expect(field.scrollLeft).toBe(0);
    } finally {
      delete (HTMLInputElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('says what is wrong without a box', async () => {
    show(InlineInput, { value: 'a/b', invalid: true, 'aria-label': 'Name' });
    await settle();
    expect($('[data-inline-input]').getAttribute('aria-invalid')).toBe('true');
  });

  it('has the look of the text it stands in: inherited, without a ground, an edge, a ring or room', () => {
    const [source] = Object.values(
      import.meta.glob<string>('./InlineInput.svelte', { query: '?raw', import: 'default', eager: true }),
    );
    const style = /<style>([\s\S]*)<\/style>/.exec(source ?? '')?.[1];
    for (const rule of [
      'font: inherit',
      'letter-spacing: inherit',
      'color: inherit',
      'padding: 0',
      'border: 0',
      'background: transparent',
      'outline: none',
      'field-sizing: content',
    ])
      expect(style, rule).toContain(rule);
  });
});

describe('the place of an inline input', () => {
  /** A line with a field as wide as its text and a button, the line the field's place. */
  function line() {
    const place = document.createElement('div');
    const field = document.createElement('input');
    field.dataset.inlineInput = '';
    field.value = 'notes.md';
    const gap = document.createElement('span');
    const button = document.createElement('button');
    place.append(field, gap, button);
    document.body.append(place);
    const off = inlinePlace(place);
    field.focus();
    field.setSelectionRange(2, 2);
    return { place, field, gap, button, off };
  }
  const down = (el: Element) => {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    el.dispatchEvent(event);
    return event;
  };

  it('keeps the edit on a press beside the text, the caret at its end', () => {
    const { field, gap, off } = line();
    expect(down(gap).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([8, 8]);
    off();
  });

  it('leaves a press in the field, on a control or after the edit to the browser', () => {
    const { place, field, button, off } = line();
    expect(down(field).defaultPrevented).toBe(false);
    expect(down(button).defaultPrevented).toBe(false);
    field.remove();
    expect(down(place).defaultPrevented).toBe(false);
    off();
  });
});
