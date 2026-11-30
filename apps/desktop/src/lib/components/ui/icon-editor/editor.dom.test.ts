// The icon editor in a DOM: its preview of the places of each kind, the two steps behind their
// buttons, the tabs of the signs and a search over all three, the skin tone, the letters a name
// suggests, the colours as finished marks with those of the others marked; Done gives the draft,
// Cancel and Escape nothing.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkLook } from '$lib/identity';
import { $, all, cleanup, click, press, settle, show } from '../dom';
import IconEditor from './IconEditor.svelte';
import type { IconEditorProps } from './types';

const VIOLET: MarkLook = { glyph: 'initial', emoji: null, letters: null, color: '#8457c9' };

function editor(props: Partial<IconEditorProps> = {}) {
  const onsave = vi.fn<IconEditorProps['onsave']>(() => null);
  const oncancel = vi.fn();
  show(IconEditor as unknown as Component<Record<string, unknown>>, {
    kind: 'account',
    name: 'Claude Personal',
    sub: 'someone@example.com',
    value: VIOLET,
    made: 'C',
    used: [
      { color: '#2f6fd0', name: 'Claude Work' },
      { color: '#108178', name: 'Claude Client' },
    ],
    flat: true,
    onsave,
    oncancel,
    ...props,
  });
  return { onsave, oncancel };
}

const tab = async (name: string): Promise<void> => {
  const found = all('[data-sign-tabs] [role="radio"]').find((r) => r.textContent?.trim() === name);
  if (!found) throw new Error(`no tab ${name}`);
  await click(found);
};
const search = async (text: string): Promise<void> => {
  const field = $('[role="searchbox"]') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const preview = (): HTMLElement[] => all('[data-mark-preview] [data-identity]');
const tableLoaded = () =>
  vi.waitFor(() => expect(all('[data-sign-grid] [data-tile-kind="emoji"]').length).toBeGreaterThan(0), {
    timeout: 8000,
  });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the icon editor', () => {
  it('shows the mark in the places of its kind, at their sizes', async () => {
    editor();
    await settle();
    const captions = all('[data-mark-preview] .text-caption > span:first-child').map((s) => s.textContent);
    expect(captions).toEqual(['Settings', 'Menus', 'Chat header', 'Side bar']);
    expect(preview().map((m) => m.style.width)).toEqual(['44px', '26px', '18px', '16px', '16px']);
    expect(preview().every((m) => m.dataset.letters === 'C')).toBe(true);
    await cleanup();
    editor({ kind: 'project', name: 'atlas', sub: 'C:\\src\\atlas', made: 'A' });
    await settle();
    expect(all('[data-mark-preview] [data-project-mark]').map((m) => m.style.width)).toEqual([
      '44px',
      '28px',
      '26px',
      '16px',
    ]);
    await cleanup();
    editor({ kind: 'browser', name: 'Work', made: 'W' });
    await settle();
    expect(preview().map((m) => m.style.width)).toEqual(['24px', '18px', '26px']);
  });

  it('tries a sign under the pointer, keeps a click, and gives the draft on Done', async () => {
    const { onsave } = editor();
    await tab('Glyphs');
    $('[data-tile="landmark"]').dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect(preview()[0]?.dataset.glyph).toBe('landmark');
    $('[data-sign-grid]').dispatchEvent(new PointerEvent('pointerleave'));
    await settle();
    expect(preview()[0]?.dataset.letters).toBe('C');
    await click('[data-tile="briefcase"]');
    expect($('[data-step="sign"]').textContent).toContain('Briefcase');
    await click('[data-editor-done]');
    expect(onsave).toHaveBeenCalledWith({ ...VIOLET, glyph: 'briefcase' });
    // What was chosen leads Recent the next time.
    await cleanup();
    editor();
    await tab('Glyphs');
    expect($('[data-sign-head="recent"]').textContent).toContain('Recent');
    expect(all('[data-sign-grid] [data-tile]')[0]?.dataset.tile).toBe('briefcase');
  });

  it('finds an emoji, a sign and letters with one search, and the emoji in the tone chosen', async () => {
    const { onsave } = editor();
    await tab('Emoji');
    await tableLoaded();
    await search('globe');
    expect(all('[data-sign-head]').map((h) => h.dataset.signHead)).toEqual(['emoji', 'glyphs']);
    expect(all('[data-tile-kind="emoji"]').map((t) => t.dataset.tile)).toContain('globe_with_meridians');
    expect(all('[data-tile-kind="glyph"]').map((t) => t.dataset.tile)).toEqual(['globe']);
    expect(all('[data-sign-rail], [data-search-letters]')).toEqual([]);
    await search('ca');
    expect($('[data-search-letters]').textContent).toContain('Use “CA” as letters');
    await search('waving hand');
    expect(all('[data-tile-kind="emoji"]').map((t) => t.dataset.tile)).toEqual(['waving_hand']);
    // One skin tone for all that have tones.
    await click('[data-tone-button]');
    await click('[data-tone="medium"]');
    expect(all('[data-tone-menu]')).toEqual([]);
    expect(all('[data-tile-kind="emoji"]').map((t) => t.dataset.tile)).toEqual(['waving_hand-medium']);
    await click('[data-tile="waving_hand-medium"]');
    await click('[data-editor-done]');
    expect(onsave).toHaveBeenCalledWith({ ...VIOLET, emoji: 'waving_hand-medium' });
  });

  it('suggests the letters of the name, and takes what is typed', async () => {
    const { onsave } = editor();
    await tab('Letters');
    expect(all('[data-letters-suggestion]').map((s) => s.dataset.lettersSuggestion)).toEqual([
      'CP',
      'P',
      'PE',
      'C',
    ]);
    await click('[data-letters-suggestion="CP"]');
    expect(preview()[0]?.dataset.letters).toBe('CP');
    // Under 26 px one letter.
    expect(preview()[3]?.dataset.letters).toBe('C');
    const field = $('[data-letters-field]') as HTMLInputElement;
    field.value = 'a!';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(document.body.textContent).toContain('Type one or two letters or digits');
    field.value = 'xy';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await click('[data-editor-done]');
    expect(onsave).toHaveBeenCalledWith({ ...VIOLET, letters: 'XY' });
  });

  it('offers the 24 colours as finished marks, the chosen one ringed, those of the others marked', async () => {
    const { onsave } = editor({ value: { ...VIOLET, emoji: 'fox' } });
    await click('[data-step="color"]');
    const colours = all('[data-color]');
    expect(colours).toHaveLength(24);
    expect(
      colours.every((c) => c.querySelector('[data-identity]')?.getAttribute('data-emoji') === 'fox'),
    ).toBe(true);
    expect(
      colours.filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.dataset.color),
    ).toEqual(['#8457c9']);
    expect(colours.filter((c) => c.querySelector('[data-color-used]')).map((c) => c.dataset.color)).toEqual([
      '#108178',
      '#2f6fd0',
    ]);
    expect($('[data-color="#2f6fd0"]').getAttribute('aria-label')).toBe('Blue, Also Claude Work');
    $('[data-color="#178357"]').dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect($('[data-mark-preview]').textContent).toContain('Emerald');
    await click('[data-color="#c7454f"]');
    expect($('[data-step="color"]').textContent).toContain('Crimson');
    // Back to the sign: the same button.
    await click('[data-step="sign"]');
    expect(all('[data-color]')).toEqual([]);
    await click('[data-editor-done]');
    expect(onsave).toHaveBeenCalledWith({ ...VIOLET, emoji: 'fox', color: '#c7454f' });
  });

  it('goes back to what it was made as on Reset; Cancel and Escape give nothing, nor Done unchanged', async () => {
    const reset: MarkLook = { glyph: 'initial', emoji: null, letters: null, color: '#677181' };
    const { onsave, oncancel } = editor({ value: { ...VIOLET, glyph: 'rocket' }, reset });
    await click('[data-editor-reset]');
    expect(preview()[0]?.dataset.letters).toBe('C');
    await click('[data-editor-done]');
    expect(onsave).toHaveBeenCalledWith(reset);
    await cleanup();

    const second = editor();
    await click('[data-editor-done]');
    expect([second.onsave.mock.calls.length, second.oncancel.mock.calls.length]).toEqual([0, 1]);
    await cleanup();
    const third = editor();
    await tab('Glyphs');
    await click('[data-tile="briefcase"]');
    await press('Escape');
    expect([third.onsave.mock.calls.length, third.oncancel.mock.calls.length]).toEqual([0, 1]);
    void oncancel;
  });

  it('says why Done did not keep it, and stays', async () => {
    const { onsave } = editor();
    onsave.mockImplementation(() => 'The icon was not saved');
    await tab('Glyphs');
    await click('[data-tile="briefcase"]');
    await click('[data-editor-done]');
    expect($('[data-editor-foot] [role="alert"]').textContent).toBe('The icon was not saved');
    expect(all('[data-icon-editor]')).toHaveLength(1);
  });
});
