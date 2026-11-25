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
  #entries = $state.raw<readonly Entry[]>([]);
  #listeners: readonly (() => void)[] = [];

  /** In the order they opened: the last one is on top of those of its layer. */
  get list(): readonly Overlay[] {
    return this.#entries;
  }

  /** Until the returned function is called, `el` floats over the app. */
  add(el: HTMLElement, o: { kind: OverlayKind; radius: number; close?: () => void }): () => void {
    const entry: Entry = { el, kind: o.kind, radius: o.radius, close: o.close };
    // An attachment runs in an effect, which must not depend on the list it adds to.
    this.#entries = [...untrack(() => this.#entries), entry];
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
      const entries = untrack(() => this.#entries);
      if (!entries.includes(entry)) return;
      this.#entries = entries.filter((e) => e !== entry);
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
    for (const e of untrack(() => this.#entries).toReversed()) {
      if (e.kind === 'menu' || e.kind === 'popover') e.close?.();
    }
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
