// What floats over the app right now: menus, popovers, dialogs, the settings window, tooltips and
// notices (docs/design/redesign/design-system.md 5.7). The primitives of components/ui put their
// element in here while it is mounted; nothing else floats. The browser pane reads the list,
// because the engine's window covers whatever the app draws under it: it opens a hole for a menu
// and shows a still picture under a dialog. A chat that streams beside the page costs it nothing,
// since nothing watches the document.

import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

export type OverlayKind = 'menu' | 'popover' | 'notice' | 'dialog' | 'sheet' | 'tooltip';

export interface Overlay {
  readonly el: HTMLElement;
  readonly kind: OverlayKind;
  /** The corner radius of the element, px. */
  readonly radius: number;
}

interface Entry extends Overlay {
  readonly close?: () => void;
}

/** bits-ui moves a floating element by the style of this parent. */
const WRAPPER = 'data-bits-floating-content-wrapper';

export class Overlays {
  /**
   * What is mounted, as it is now. The list is made from it, never from the list: an attachment adds
   * and removes in the middle of a flush, where the list may still read as it was when the flush began,
   * and a list made from that would lose what came meanwhile.
   */
  #mounted: readonly Entry[] = [];
  #entries = $state.raw<readonly Entry[]>([]);
  #listeners: readonly (() => void)[] = [];

  /** In the order they opened: the last one is on top of those of its layer. */
  get list(): readonly Overlay[] {
    // Read for its changes; what is mounted now is the answer, also to a listener told in a flush.
    void this.#entries;
    return this.#mounted;
  }

  /** Until the returned function is called, `el` floats over the app. */
  add(el: HTMLElement, o: { kind: OverlayKind; radius: number; close?: () => void }): () => void {
    const entry: Entry = { el, kind: o.kind, radius: o.radius, close: o.close };
    this.#set([...this.#mounted, entry]);
    const told = () => this.#tell();
    const sizes = new ResizeObserver(told);
    sizes.observe(el);
    const moves = new MutationObserver(told);
    const wrapper = el.parentElement;
    if (wrapper?.hasAttribute(WRAPPER)) {
      moves.observe(wrapper, { attributes: true, attributeFilter: ['style'] });
    }
    this.#tell();
    return () => {
      sizes.disconnect();
      moves.disconnect();
      if (!this.#mounted.includes(entry)) return;
      this.#set(this.#mounted.filter((e) => e !== entry));
      this.#tell();
    };
  }

  /** `f` is called when an overlay comes, goes, changes its size or is placed elsewhere. */
  onchange(f: () => void): () => void {
    this.#listeners = [...this.#listeners, f];
    return () => (this.#listeners = this.#listeners.filter((g) => g !== f));
  }

  /** Closes the menus and popovers, the newest first. Dialogs, the settings window and notices stay. */
  closeFloating(): void {
    for (const e of this.#mounted.toReversed()) {
      if (e.kind === 'menu' || e.kind === 'popover') e.close?.();
    }
  }

  #set(entries: readonly Entry[]): void {
    this.#mounted = entries;
    this.#entries = entries;
  }

  #tell(): void {
    untrack(() => {
      for (const f of this.#listeners) f();
    });
  }
}

export const overlays = new Overlays();

/**
 * Registers the element it is attached to for as long as it is mounted. `close` sets the `open`
 * of the overlay's own root; it is never a synthetic Esc, which would reach the chat.
 */
export function overlay(kind: OverlayKind, radius: number, close?: () => void): Attachment<HTMLElement> {
  return (el) => overlays.add(el, { kind, radius, close });
}
