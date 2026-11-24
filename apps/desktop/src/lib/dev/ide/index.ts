// DEV ONLY (W3-13 phase A, docs/design/ide-layout.md). A static mock of the IDE layout,
// rendered by the real app shell around the real chat view, for the user's review before
// anything is built. AppShell loads it only inside `if (import.meta.env.DEV)` and only when
// the dev-mock flags carry `ide:<scene>` (SCENES in scene.svelte.ts), so production builds
// contain none of it (scripts/check-dev-mocks.mjs). Nothing in it is functional.

import type { Component } from 'svelte';
import { ui } from '$lib/stores';
import IdeMock from './IdeMock.svelte';
import { ide, SCENES } from './scene.svelte';

/** The mock layout for `ide:<scene>` among the flags, or null (the normal shell). */
export function ideLayout(flags: string): Component | null {
  if (!import.meta.env.DEV) return null;
  const name = flags
    .split(',')
    .map((f) => f.trim())
    .find((f) => f.startsWith('ide:'))
    ?.slice(4);
  const scene = name ? SCENES[name] : undefined;
  if (!scene) return null;
  ide.scene = scene;
  // The title bar's panel toggle shows the scene's right panel as open; the chat view's own
  // copy of the panel is hidden by the mock (the shell owns the panel in this layout).
  queueMicrotask(() => (ui.panelOpen = scene.panel !== 'closed'));
  return IdeMock;
}
