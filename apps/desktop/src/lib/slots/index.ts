// Slots (W2-00b): places in a component where later work packages add their own component
// with one registration line in the slot's list, instead of editing the component. Each list
// lives beside the component that renders it (components/*/slots.ts); entries render in
// list order, each with the slot's props.

import type { Component } from 'svelte';

// Props of slot components are plain objects; `any` keeps Component<P> assignable here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface SlotEntry<P extends Record<string, any> = Record<string, never>> {
  /** Unique in its list (the keyed each block and the tests use it). */
  readonly id: string;
  readonly component: Component<P>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Slot<P extends Record<string, any> = Record<string, never>> = readonly SlotEntry<P>[];

/** The ids of a slot's entries that are not unique (none in a well-formed list). */
export function duplicateIds(slot: readonly { readonly id: string }[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { id } of slot) (seen.has(id) ? twice : seen).add(id);
  return [...twice];
}
