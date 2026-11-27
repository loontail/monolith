// Branch opens the new chat with its composer focused (chat.md 2.3), also when the menu that ran it
// still had the keys; a branch that did not open leaves the focus alone.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatActions, layout } from '$lib/stores';
import { branchAndFocus } from './focus';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A menu row that has the keys, and the tab view of the chat that opens with its composer. */
function scene(): { row: HTMLElement; box: HTMLTextAreaElement } {
  const row = document.createElement('div');
  row.tabIndex = -1;
  row.setAttribute('role', 'menuitem');
  const view = document.createElement('section');
  view.dataset.tabView = 't2';
  const composer = document.createElement('div');
  composer.dataset.composer = '';
  const box = document.createElement('textarea');
  composer.append(box);
  view.append(composer);
  document.body.append(row, view);
  row.focus();
  vi.spyOn(layout, 'active', 'get').mockReturnValue({ id: 't2' } as typeof layout.active);
  return { row, box };
}

describe('Branch and the keys', () => {
  it('gives the new chat’s composer the focus before the menu closes', async () => {
    const { box } = scene();
    vi.spyOn(chatActions, 'branch').mockResolvedValue(true);
    let focusedAtClose: Element | null = null;
    await branchAndFocus('s1', null, () => (focusedAtClose = document.activeElement));
    expect(focusedAtClose).toBe(box);
    expect(document.activeElement).toBe(box);
  });

  it('leaves the focus where it is when no chat opened', async () => {
    const { row } = scene();
    vi.spyOn(chatActions, 'branch').mockResolvedValue(false);
    const close = vi.fn();
    await branchAndFocus('s1', 'u1', close);
    expect(close).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(row);
  });
});
