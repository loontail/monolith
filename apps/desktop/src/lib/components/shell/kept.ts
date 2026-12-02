// Which tabs of the window have a mounted view. The active one; the head chat of the set on screen
// always (its scroll, its draft, its live rows) and, while New chat heads the set, the chat that
// headed it before; and the last `KEPT_VIEWS` views of the kinds kept a while (`keep: 'recent'`:
// Git, files) that were on screen, of any project's set: going back to one, also after a project
// switch, finds it as it was left, its data and its scroll, without reading it again. A tab that
// was never on screen has nothing to keep, and a closed one is forgotten.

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
}

export class KeptViews {
  /** The ids of the views kept a while that were on screen, the latest first. */
  #lately: string[] = [];

  /** A tab is on screen. */
  shown(tab: TabRef): void {
    if (TABS[tab.kind].keep !== 'recent') return;
    this.#lately = [tab.id, ...this.#lately.filter((id) => id !== tab.id)];
  }

  /** The tabs whose views are mounted, those of the set on screen first. */
  mounted({ active, tabs, all, keptChat }: CentreTabs): TabRef[] {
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
    return keptChat ? [...out, keptChat] : out;
  }
}
