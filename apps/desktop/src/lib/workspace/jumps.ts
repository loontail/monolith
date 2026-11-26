// Back and forward through the places the user jumped between (files-editor.md 2.5): a definition, a
// search result, a problem, a symbol, a line. Alt+Left and Alt+Right, without buttons. It lasts for
// this run. Pure over the two functions that know the window (open.ts hands them in).

import { pathKey, type TabTarget } from '$lib/layout/strip';

export interface Place {
  target: TabTarget;
  /** 1-based. */
  line: number;
}

export const MAX_PLACES = 50;
/** Places this near each other in one file are one. */
const NEAR = 3;

const sameFile = (a: TabTarget, b: TabTarget): boolean =>
  pathKey(a.base) === pathKey(b.base) && pathKey(a.path) === pathKey(b.path);

const near = (a: Place, b: Place): boolean =>
  sameFile(a.target, b.target) && Math.abs(a.line - b.line) <= NEAR;

export interface JumpDeps {
  /** Where the caret is; null: no text is on screen. */
  here(): Place | null;
  go(place: Place): void;
}

export class Jumps {
  readonly #deps: JumpDeps;
  #places: Place[] = [];
  /** The place the user is at, or left for another one. */
  #at = -1;

  constructor(deps: JumpDeps) {
    this.#deps = deps;
  }

  /** The user jumps to `place`: it and where they are come into the list. */
  record(place: Place): void {
    const here = this.#deps.here();
    if (here) this.#push(here);
    this.#push(place);
  }

  /** The user leaves where they are for a place that is not known yet (a definition). */
  mark(): void {
    const here = this.#deps.here();
    if (here) this.#push(here);
  }

  #push(place: Place): void {
    const last = this.#places[this.#at];
    // What lay ahead is another way now.
    this.#places.length = this.#at + 1;
    if (last && near(last, place)) this.#places[this.#at] = place;
    else this.#places.push(place);
    if (this.#places.length > MAX_PLACES) this.#places.splice(0, this.#places.length - MAX_PLACES);
    this.#at = this.#places.length - 1;
  }

  back(): boolean {
    const here = this.#deps.here();
    const at = this.#places[this.#at];
    if (!at) return false;
    if (here && !near(here, at)) {
      // The user moved on from the last place: back is to it, and forward to here.
      this.#places.splice(this.#at + 1, 0, here);
      if (this.#places.length > MAX_PLACES) {
        this.#places.shift();
        this.#at--;
      }
      this.#deps.go(at);
      return true;
    }
    return this.#move(-1);
  }

  forward(): boolean {
    return this.#move(1);
  }

  #move(step: 1 | -1): boolean {
    const to = this.#places[this.#at + step];
    if (!to) return false;
    this.#at += step;
    this.#deps.go(to);
    return true;
  }

  /** How many places are kept (tests). */
  get size(): number {
    return this.#places.length;
  }
}
