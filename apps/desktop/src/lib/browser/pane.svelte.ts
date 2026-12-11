// Where the pane is. The page
// lives in a window of the engine's over the app's own, so it covers whatever the UI draws there
// (airspace). What floats over the app is in one registry ($lib/overlays.svelte): nothing here watches
// the document, so a chat that streams beside the page costs the pane nothing.
//
// - A menu, a popover, a notice or a tooltip over a live page is seen through a hole in the engine's
//   window: the page stays live and takes the mouse around it. What is seen so is marked
//   (`data-over-page`): it is drawn as the page lets it (theme.css `frost`: the card, no motion, no
//   shadow), and nothing else that floats is. An engine without holes (`cutouts`) shows a still
//   picture under menus and popovers instead, makes a notice's rows the end of the pane, and leaves
//   tooltips under the page.
// - A dialog or the settings window dims the page: a still picture stands in, the window hides.
// - An element of the app in full screen (a video) that is not the pane's own hides the window: the
//   tab still counts as shown, and is there again as the element leaves.
// - While the picture stands in, the tab still counts as shown: nothing on screen is suspended.
//
// Calls are made one at a time and only the last wanted place is sent.

import { overlays, type Overlay } from '@monolith/design-system/overlays';
import { paneRect, touches, type Rect } from './model';
import { browserPort, type PaneHole } from './port';

/** How long the picture stays under the live page after a freeze (it is live after 0.5 s). */
const THAW_MS = 700;
/** How long a freeze waits for its picture before the window goes anyway. */
export const FREEZE_CAP_MS = 150;
/** As many holes as the engine cuts. */
export const MAX_HOLES = 8;

interface Place {
  rect: Rect | null;
  tab: number | null;
  holes: readonly PaneHole[];
  /** The tab that is on screen for the user, also while a picture stands in for it. */
  shown: number | null;
}

const HIDDEN: Place = { rect: null, tab: null, holes: [], shown: null };

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

const sameHole = (a: PaneHole, b: PaneHole | undefined) =>
  !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.radius === b.radius;

const same = (a: Place, b: Place) =>
  a.tab === b.tab &&
  a.shown === b.shown &&
  sameRect(a.rect, b.rect) &&
  a.holes.length === b.holes.length &&
  a.holes.every((h, i) => sameHole(h, b.holes[i]));

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

/** Another element of the app fills the screen: nothing around it is seen. */
const elsewhereFullscreen = (slot: HTMLElement) => {
  const el = document.fullscreenElement;
  return el instanceof Element && !el.contains(slot);
};

/** What dims the page: it is never seen through a hole. */
const dims = (o: Overlay) => o.kind === 'dialog' || o.kind === 'sheet';

/** The holes of what lies over the pane, the first that opened first. */
export function holesOf(over: readonly { rect: Rect; radius: number }[]): PaneHole[] {
  return over.slice(0, MAX_HOLES).map(({ rect, radius }) => ({ ...rect, radius }));
}

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/** The picture is ready to be drawn: decoded, or known to be broken. */
async function decoded(src: string): Promise<boolean> {
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
    return img.naturalWidth > 1 && img.naturalHeight > 1;
  } catch {
    return false;
  }
}

export interface PaneOptions {
  /** Hears which engine tab is on screen (a covered one is). */
  shown: (tab: number | null) => void;
  /** The engine can cut holes in its window. */
  cutouts: () => boolean;
}

export class PaneController {
  /** The picture that stands in for the page; null while it is live. */
  frozen = $state<string | null>(null);
  /** The size the picture was taken at, CSS px: it is drawn so, from the top left. */
  frozenSize = $state<{ width: number; height: number } | null>(null);
  /** The page is covered: its picture stands in (or the slot's ground until it comes). */
  covered = $state(false);
  /** The engine shows the page now, and what floats over it is seen through holes. */
  live = $state(false);

  #slot: HTMLElement | null = null;
  #tab: number | null = null;
  /** The pane hides although it has a tab: the pane's own view is shown instead. */
  #hold = false;
  /** Something of its page has arrived: before, the engine shows nothing, and there is no picture. */
  #ready = true;
  #sent: Place = HIDDEN;
  #wanted: Place = HIDDEN;
  #busy = false;
  #again = false;
  #stop: (() => void) | null = null;
  #frame = 0;
  #thaw: ReturnType<typeof setTimeout> | undefined;
  /** Each freeze has its number: one that was overtaken leaves the picture alone. */
  #freezes = 0;
  readonly #options: PaneOptions;

  constructor(options: PaneOptions) {
    this.#options = options;
  }

  /** The pane's slot is on screen, with `tab` in it (null: none yet). */
  attach(slot: HTMLElement, tab: number | null, hold = false, ready = true): void {
    if (tab !== this.#tab) {
      // Another page: its picture is not this one's.
      this.#unfreeze();
    }
    this.#tab = tab;
    this.#hold = hold;
    this.#ready = ready;
    if (slot !== this.#slot) {
      this.#stop?.();
      this.#slot = slot;
      this.#stop = this.#watch(slot);
    }
    this.update();
  }

  /** The slot left the screen: so does the pane, at once. */
  detach(slot: HTMLElement): void {
    if (slot !== this.#slot) return;
    this.#stop?.();
    this.#stop = null;
    this.#slot = null;
    this.#tab = null;
    this.#unfreeze();
    this.update();
  }

  #watch(slot: HTMLElement): () => void {
    const soon = () => this.#soon();
    const sizes = new ResizeObserver(() => {
      // A picture of another size is taken again.
      if (this.covered) void this.refresh();
      soon();
    });
    sizes.observe(slot);
    const stopOverlays = overlays.onchange(soon);
    window.addEventListener('resize', soon);
    document.addEventListener('fullscreenchange', soon);
    // A click in the page, or another program: menus and popovers close, as native ones do.
    const blur = () => overlays.closeFloating();
    window.addEventListener('blur', blur);
    return () => {
      sizes.disconnect();
      stopOverlays();
      window.removeEventListener('resize', soon);
      document.removeEventListener('fullscreenchange', soon);
      window.removeEventListener('blur', blur);
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
    };
  }

  #soon(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.update();
    });
  }

  /** Looks at the slot and what is over it, and places the pane accordingly. */
  update(): void {
    const slot = this.#slot;
    const tab = this.#tab;
    if (!slot || tab === null || this.#hold) {
      if (this.covered) this.#unfreeze();
      this.#place(HIDDEN);
      return;
    }
    if (elsewhereFullscreen(slot)) {
      if (this.covered) this.#unfreeze();
      this.#place({ ...HIDDEN, shown: tab });
      return;
    }
    const box = rectOf(slot);
    const cutouts = this.#options.cutouts();
    // A tooltip is seen through a hole, or not at all: it never stills the page.
    const over = overlays.list
      .filter((o) => (cutouts || o.kind !== 'tooltip') && !slot.contains(o.el))
      .map((o) => ({ overlay: o, rect: rectOf(o.el) }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0 && touches(box, rect));
    const still = over.some(({ overlay: o }) => dims(o) || (!cutouts && o.kind !== 'notice'));
    if (still && !this.#ready) {
      // Nothing of the page is there to picture, but the engine shows the tab on screen by itself the
      // moment something arrives: it must not be that tab then. Its picture comes when it arrives.
      if (this.covered) this.#unfreeze();
      this.#place({ ...HIDDEN, shown: tab });
      return;
    }
    if (still) {
      if (!this.covered) void this.#freeze(tab, box);
      return;
    }
    this.#thawSoon();
    if (cutouts) {
      const holed = over.slice(0, MAX_HOLES);
      const holes = holesOf(holed.map(({ overlay, rect }) => ({ rect, radius: overlay.radius })));
      this.#place(
        { rect: box, tab, holes, shown: tab },
        holed.map(({ overlay }) => overlay.el),
      );
      return;
    }
    // Only notices are left: the pane ends above them.
    const rect = paneRect(
      box,
      over.map(({ rect }) => rect),
    );
    this.#place({ rect, tab: rect ? tab : null, holes: [], shown: rect ? tab : null });
  }

  /** A new picture while the page is covered: its size changed, or the page did. */
  async refresh(): Promise<void> {
    const slot = this.#slot;
    const tab = this.#tab;
    if (!this.covered || !slot || tab === null) return;
    const turn = this.#freezes;
    const box = rectOf(slot);
    const r = await browserPort().capture(tab);
    if (r.status !== 'ok' || !(await decoded(r.data))) return;
    if (!this.covered || this.#tab !== tab || turn !== this.#freezes) return;
    this.frozen = r.data;
    this.frozenSize = { width: box.width, height: box.height };
  }

  /** A picture first, decoded and drawn, then the window goes; it waits for the picture 150 ms. */
  async #freeze(tab: number, box: Rect): Promise<void> {
    clearTimeout(this.#thaw);
    this.covered = true;
    const turn = ++this.#freezes;
    const current = () => this.covered && this.#tab === tab && turn === this.#freezes;
    const picture = (async () => {
      const r = await browserPort().capture(tab);
      return r.status === 'ok' && (await decoded(r.data)) ? r.data : null;
    })();
    let late: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<'late'>((done) => (late = setTimeout(() => done('late'), FREEZE_CAP_MS)));
    const first = await Promise.race([picture, cap]);
    clearTimeout(late);
    if (!current()) return;
    if (first !== 'late' && first !== null) {
      this.frozen = first;
      this.frozenSize = { width: box.width, height: box.height };
      // The picture is on screen before the window leaves it.
      await frame();
      if (!current()) return;
    }
    // Never a menu under the page: without its picture the slot shows its ground.
    this.#place({ ...HIDDEN, shown: tab });
    if (first === 'late') {
      const after = await picture;
      if (after && current()) {
        this.frozen = after;
        this.frozenSize = { width: box.width, height: box.height };
      }
    }
  }

  /** The page shows again; its picture stays under it a moment, while it paints. */
  #thawSoon(): void {
    if (!this.covered) return;
    this.covered = false;
    this.#freezes += 1;
    clearTimeout(this.#thaw);
    this.#thaw = setTimeout(() => {
      if (!this.covered) {
        this.frozen = null;
        this.frozenSize = null;
      }
    }, THAW_MS);
  }

  #unfreeze(): void {
    clearTimeout(this.#thaw);
    this.#freezes += 1;
    this.covered = false;
    this.frozen = null;
    this.frozenSize = null;
  }

  /** `holed`: what is seen through the holes of `place`. */
  #place(place: Place, holed: readonly HTMLElement[] = []): void {
    this.live = place.rect !== null && place.tab !== null && this.#options.cutouts();
    markLive(this.live);
    markOver(this.live ? holed : []);
    void this.#send(place);
  }

  async #send(place: Place): Promise<void> {
    this.#wanted = place;
    if (this.#busy) {
      this.#again = true;
      return;
    }
    this.#busy = true;
    try {
      do {
        this.#again = false;
        const next = this.#wanted;
        if (same(next, this.#sent)) continue;
        this.#sent = next;
        this.#options.shown(next.shown);
        const r = await browserPort().place(next.rect, next.tab, next.holes);
        // The tab is gone, or the call failed: ask again with the next change.
        if (r.status === 'error') this.#sent = HIDDEN;
      } while (this.#again);
    } finally {
      this.#busy = false;
    }
  }
}

/** The page is live: a panel that may stand over it draws its own ground, not frost (theme.css). */
function markLive(live: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.toggleAttribute('data-pane-live', live);
}

/**
 * What is seen through a hole in the live page neither moves nor throws a shadow, and is the card
 * itself (theme.css `frost`); what floats elsewhere keeps its motion and its frost. One that was so a
 * moment ago and is not now (it moved off the page, or went) is let go of, wherever it is.
 */
function markOver(holed: readonly HTMLElement[]): void {
  if (typeof document === 'undefined') return;
  for (const el of document.querySelectorAll<HTMLElement>('[data-over-page]'))
    if (!holed.includes(el)) el.removeAttribute('data-over-page');
  for (const el of holed) if (!el.hasAttribute('data-over-page')) el.setAttribute('data-over-page', '');
}
