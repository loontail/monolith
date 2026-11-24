// The bottom panel's views (W3-15): one entry per BOTTOM_PANELS id (stores/ui.svelte.ts),
// enforced by the type. A new panel (Problems, Output) is its component here and its id and
// label there. W3-13 phase B owns the region's place in the layout.

import type { Component } from 'svelte';
import type { BottomPanel } from '$lib/stores/ui.svelte';
import TerminalPanel from '../terminal/TerminalPanel.svelte';

export interface BottomPanelProps {
  /** The panel is open and shows this view. */
  visible: boolean;
}

export const BOTTOM_PANEL_VIEWS: Readonly<Record<BottomPanel, Component<BottomPanelProps>>> = {
  terminal: TerminalPanel,
};

/** Height limits of the panel, in CSS pixels (the window's share caps it too). */
export const MIN_HEIGHT = 120;
export const DEFAULT_HEIGHT = 280;
export const MAX_SHARE = 0.8;

/** A height the panel may take in a window `windowHeight` tall. */
export function clampHeight(height: number, windowHeight: number): number {
  const max = Math.max(MIN_HEIGHT, Math.floor(windowHeight * MAX_SHARE));
  return Math.round(Math.min(max, Math.max(MIN_HEIGHT, Number.isFinite(height) ? height : DEFAULT_HEIGHT)));
}
