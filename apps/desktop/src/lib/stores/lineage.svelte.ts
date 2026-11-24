// The lineage view's data (W3-12; lib/chat/lineage.ts): for an open branch, the parents it
// continues (`session_lineage`) and each one's stored events up to its fork point
// (`session_lineage_events`, a page at a time), built into a read-only timeline per parent.
// Reads only: nothing here reaches a CLI or the parent's own view.

import { SvelteMap } from 'svelte/reactivity';
import { chatEvent } from '$lib/chat/events';
import type { LineageSection } from '$lib/chat/lineage';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, LineageLink, SessionId } from '$lib/runtime/types';

/** One branch's lineage as read. */
export class LineageView {
  sections = $state.raw<LineageSection[]>([]);
  loading = $state(true);
  error = $state.raw<CommandError | null>(null);
  /** What the view was read for (a moved fork point reads it again). */
  key: string | null = null;
}

/** Most pages of one parent read for the view (2000 events each). */
const MAX_PAGES = 50;

export class LineageStore {
  readonly #views = new SvelteMap<SessionId, LineageView>();
  readonly #rt: () => Runtime;

  constructor(rt: () => Runtime) {
    this.#rt = rt;
  }

  get(id: SessionId): LineageView | undefined {
    return this.#views.get(id);
  }

  /**
   * Reads the lineage of branch `id` (once per `key`, the fork point the list knows: a moved
   * one reads it again). A read only.
   */
  async load(id: SessionId, key: string): Promise<void> {
    let view = this.#views.get(id);
    if (view?.key === key) return;
    if (!view) {
      view = new LineageView();
      this.#views.set(id, view);
    }
    view.key = key;
    view.loading = true;
    const links = await call(() => this.#rt().sessions.lineage(id));
    if (links.status === 'error') {
      view.error = links.error;
      view.loading = false;
      return;
    }
    view.error = null;
    const sections: LineageSection[] = [];
    for (const link of links.data) sections.push(await this.#section(id, link));
    if (view.key !== key) return;
    view.sections = sections;
    view.loading = false;
  }

  /** A parent's events up to its fork point, as a settled, read-only timeline. */
  async #section(id: SessionId, link: LineageLink): Promise<LineageSection> {
    if (!link.exists) return { link, items: [], loading: false, error: null };
    const timeline = new ChatTimeline((run) => run());
    let after = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await call(() => this.#rt().sessions.lineageEvents(id, link.sessionId, after));
      if (result.status === 'error') return { link, items: [], loading: false, error: result.error.message };
      const events = result.data.events.map(chatEvent).filter((e) => e !== null);
      timeline.apply(events);
      timeline.flush();
      after = result.data.events.at(-1)?.seq ?? after;
      if (!result.data.more) break;
    }
    // Nothing of the parent runs here: no open turn, streaming block or running tool.
    timeline.settle(false);
    timeline.flush();
    return { link, items: timeline.items, loading: false, error: null };
  }

  forget(id: SessionId): void {
    this.#views.delete(id);
  }
}
