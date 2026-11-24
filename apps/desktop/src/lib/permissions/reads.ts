// D1 (ADR 0009) for one Permissions view (the panel's Permissions tab, Settings ›
// Permissions; W3-07): while the user has it open, the window is on screen and the chat's
// process is ready, it asks for the rules once when it opens, and again only on its Refresh
// click. A new open (the view closed and opened again, another chat, a new process) asks
// once more. No timer, no follow-ups: the runtime's 1 s floor bounds it anyway. Nothing
// else calls `permissions.read`: not a chip, not a hidden chat.

export class PermissionReads {
  #id: string | null = null;
  #visible = false;
  #ready = false;
  /** This open already asked. */
  #asked = false;

  constructor(private readonly ask: (id: string) => unknown) {}

  /**
   * The view's state changed: the chat it shows (null: none), whether it is open and on
   * screen, and whether the chat's process is ready. Returns whether it asked now.
   */
  update(id: string | null, visible: boolean, ready: boolean): boolean {
    // Another chat, the view closed, or the process went away: that open is over.
    if (id !== this.#id || !visible || !ready) this.#asked = false;
    this.#id = id;
    this.#visible = visible;
    this.#ready = ready;
    if (!visible || !ready || id === null || this.#asked) return false;
    this.#asked = true;
    this.ask(id);
    return true;
  }

  /** The view's Refresh click: asks again while the view is open and the process ready. */
  refresh(): boolean {
    if (!this.#visible || !this.#ready || this.#id === null) return false;
    this.#asked = true;
    this.ask(this.#id);
    return true;
  }

  /** The view goes away for good. */
  dispose(): void {
    this.#visible = false;
    this.#asked = false;
  }
}
