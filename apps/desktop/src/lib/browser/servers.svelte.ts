// The servers of the user's projects that run on this computer (docs/design/redesign/browser.md 2.2,
// 6.5), for a blank tab's address list. The core reads them from the system's table of listeners and
// contacts none of them; here they are read once at the start and every 2 s after, only while a blank
// tab is on screen in a visible window. Nothing polls otherwise.

import { browserPort, type LocalServer } from './port';

/** How often the list is read while it is on screen. */
export const SERVERS_EVERY = 2000;

export class LocalServers {
  /** The latest list: the project in view first, at most eight. */
  list = $state.raw<readonly LocalServer[]>([]);

  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Each start has its number: an answer of one that was stopped is dropped. */
  #run = 0;

  /** Reads the list now and every 2 s, for the project in view; returns how to stop. */
  start(project: () => string | null): () => void {
    this.stop();
    const run = ++this.#run;
    const read = async () => {
      const r = await browserPort().localServers(project());
      if (run !== this.#run) return;
      // A list that cannot be read now keeps the last one.
      if (r.status === 'ok') this.list = r.data;
      this.#timer = setTimeout(() => void read(), SERVERS_EVERY);
    };
    void read();
    return () => {
      if (run === this.#run) this.stop();
    };
  }

  stop(): void {
    this.#run += 1;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
