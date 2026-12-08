// Which tabs of the window have a mounted view. The active one; the head chat of the set on screen
// always (its scroll, its draft, its live rows) and, while New chat heads the set, the chat that
// headed it before; and the last `KEPT_VIEWS` views of the kinds kept a while (`keep: 'recent'`:
// Git, files) that were on screen, of any project's set: going back to one, also after a project
// switch, finds it as it was left, its data and its scroll, without reading it again. A tab that
// was never on screen has nothing to keep, and a closed one is forgotten. A mounted view keeps its
// place among the others whatever the strip's order or the set on screen: one moved in the page
// would lose its scroll.

import type { TabRef } from '$lib/layout/strip';
import { KEPT_VIEWS, TABS } from './registry';

export interface CentreTabs {
  readonly active: TabRef;
  /** The tabs of the set on screen. */
  readonly tabs: readonly TabRef[];
  /** The open tabs of every set, each once. */
  readonly all: readonly TabRef[];
  /** The chat kept behind New chat. */
  readonly keptChat: TabRef | null;
  /**
   * The tab whose view stays on screen through the frame of a press that chose another
   * (CenterArea), mounted where it was though the press took its tab from the strip (the Inbox).
   */
  readonly held?: TabRef | null;
}

export class KeptViews {
  /** The ids of the views kept a while that were on screen, the latest first. */
  #lately: string[] = [];
  /** The ids of the mounted views in the order they came. */
  #order: string[] = [];

  /** A tab is on screen. */
  shown(tab: TabRef): void {
    if (TABS[tab.kind].keep !== 'recent') return;
    this.#lately = [tab.id, ...this.#lately.filter((id) => id !== tab.id)];
  }

  /** The tabs whose views are mounted: those mounted before in their order, then those that come. */
  mounted(centre: CentreTabs): TabRef[] {
    const out = this.#wanted(centre);
    const at = new Map(this.#order.map((id, i) => [id, i]));
    const later = this.#order.length;
    // Stable: what comes keeps the order it is wanted in, after what was there.
    const ordered = out.toSorted((a, b) => (at.get(a.id) ?? later) - (at.get(b.id) ?? later));
    this.#order = ordered.map((tab) => tab.id);
    return ordered;
  }

  #wanted({ active, tabs, all, keptChat, held = null }: CentreTabs): TabRef[] {
    const open = new Map(all.map((tab) => [tab.id, tab]));
    for (const tab of tabs) open.set(tab.id, tab);
    this.#lately = this.#lately.filter((id) => open.has(id));
    const kept = new Set(this.#lately.slice(0, KEPT_VIEWS));
    const own = tabs.filter(
      (tab) => tab.id === active.id || TABS[tab.kind].keep === 'always' || kept.has(tab.id),
    );
    const here = new Set(own.map((tab) => tab.id));
    const elsewhere = [...kept].filter((id) => !here.has(id)).flatMap((id) => open.get(id) ?? []);
    const out = [...own, ...elsewhere];
    if (keptChat) out.push(keptChat);
    if (held && !out.some((tab) => tab.id === held.id)) out.push(held);
    return out;
  }
}
