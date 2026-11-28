// A name renamed in place: the text takes the caret at its end, nothing selected, and it is drawn
// as the text it stands in.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from './dom';
import InlineInput from './InlineInput.svelte';

afterEach(cleanup);

describe('the inline input', () => {
  it('takes the focus as it comes, the caret at the end and nothing selected', async () => {
    show(InlineInput, { value: 'Release notes', 'aria-label': 'Title' });
    await settle();
    const field = $('[data-inline-input]') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([13, 13]);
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
