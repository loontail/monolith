// The 3D viewer's orientation cube: it shows the faces the camera sees, a click asks for the view
// of the part under it, the part lights on every face it is seen on, and its two buttons say
// what they do.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import ViewCube from './ViewCube.svelte';

afterEach(cleanup);

function cube(more: Record<string, unknown> = {}) {
  const calls = { onview: vi.fn(), onfit: vi.fn(), onturn: vi.fn() };
  show(ViewCube as unknown as Component<Record<string, unknown>>, {
    theta: Math.PI * 0.2,
    phi: Math.PI * 0.38,
    up: 'z',
    ...calls,
    ...more,
  });
  return calls;
}

describe('the view cube', () => {
  it('shows the faces the camera sees, named', () => {
    cube();
    expect(all('[data-cube-face]').map((g) => g.dataset.cubeFace)).toEqual(['front', 'right', 'top']);
    expect(all('[data-cube-face] text').map((x) => x.textContent?.trim())).toEqual(['Front', 'Right', 'Top']);
  });

  it('asks for the view of a face, an edge or a corner', async () => {
    const { onview } = cube();
    await click('[data-cube-face="top"] [data-zone="0,1,0"]');
    expect(onview).toHaveBeenLastCalledWith([0, 1, 0]);
    await click('[data-cube-face="front"] [data-zone="1,1,1"]');
    expect(onview).toHaveBeenLastCalledWith([1, 1, 1]);
  });

  it('lights an edge on both faces it is seen on', async () => {
    cube();
    const edge = $('[data-cube-face="front"] [data-zone="0,1,1"]');
    edge.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    const lit = all('[data-zone].fill-selected').map((z) =>
      z.closest('[data-cube-face]')?.getAttribute('data-cube-face'),
    );
    expect(lit).toEqual(['front', 'top']);
  });

  it('asks for nothing while the model is not shown', async () => {
    const { onview } = cube({ disabled: true });
    await click('[data-cube-face="top"] [data-zone="0,1,0"]');
    expect(onview).not.toHaveBeenCalled();
  });

  it('fits, and turns the up axis, by name', async () => {
    const { onfit, onturn } = cube();
    expect($('[data-model-up]').getAttribute('aria-label')).toBe('Turn the up axis (now Z)');
    await click('[data-model-fit]');
    await click('[data-model-up]');
    expect(onfit).toHaveBeenCalledOnce();
    expect(onturn).toHaveBeenCalledOnce();
  });
});
