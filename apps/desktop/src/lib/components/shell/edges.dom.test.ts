// The edge of a part of a view whose width the window keeps (PaneEdge): the keys move the part
// within its bounds and the room its view leaves, the window keeps where it was left, a double click
// forgets it.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { layout } from '$lib/stores';
import { PANES } from '$lib/stores/layout.svelte';
import { $, cleanup, press, settle, show } from '@monolith/design-system/dom';
import EdgeOf from './PaneEdge.svelte';

const PaneEdge = EdgeOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  await cleanup();
  layout.setPaneWidth('previewSide', null, false);
  layout.setPaneWidth('hexSide', null, false);
});

describe('the edge of a part of a view', () => {
  it('moves the part within the room its view leaves, and forgets it on a double click', async () => {
    show(PaneEdge, { id: 'previewSide', label: 'Width of the side panel', max: 300 });
    const edge = $('[data-pane-edge="previewSide"]');
    expect(edge.getAttribute('aria-label')).toBe('Width of the side panel');
    expect([edge.getAttribute('aria-valuenow'), edge.getAttribute('aria-valuemax')]).toEqual(['220', '300']);
    edge.focus();
    await press('ArrowRight');
    expect(layout.paneWidth('previewSide')).toBe(236);
    await press('End');
    expect(layout.paneWidth('previewSide')).toBe(300);
    await press('Home');
    expect(layout.paneWidth('previewSide')).toBe(PANES.previewSide.min);
    edge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(layout.paneWidth('previewSide')).toBeNull();
  });

  it('forgets a width kept before on a double click where the room is less than its own', async () => {
    layout.setPaneWidth('previewSide', 500, false);
    show(PaneEdge, { id: 'previewSide', label: 'Width of the side panel', max: 200 });
    const edge = $('[data-pane-edge="previewSide"]');
    // At the most the room leaves, less than its own width.
    expect(edge.getAttribute('aria-valuenow')).toBe('200');
    edge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(layout.paneWidth('previewSide')).toBeNull();
  });

  it('of a part at the right: the arrows go the other way', async () => {
    show(PaneEdge, { id: 'hexSide', label: 'Width of the side panel', pane: 'after' });
    $('[data-pane-edge="hexSide"]').focus();
    await press('ArrowLeft');
    expect(layout.paneWidth('hexSide')).toBe(PANES.hexSide.default + 16);
    await press('ArrowRight');
    // Back at its own width: nothing is kept.
    expect(layout.paneWidth('hexSide')).toBeNull();
  });
});
