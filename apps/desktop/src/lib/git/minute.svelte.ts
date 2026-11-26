// What the clock reads for ages ("12 min"): it goes on once a minute, while something shows it.

const MINUTE = 60_000;

class Minute {
  #now = $state(Date.now());
  #users = 0;
  #timer: ReturnType<typeof setInterval> | null = null;

  get now(): number {
    return this.#now;
  }

  /** An age shows: call it in an effect. */
  readonly follow = (): (() => void) => {
    this.#users++;
    this.#timer ??= setInterval(() => (this.#now = Date.now()), MINUTE);
    this.#now = Date.now();
    return () => {
      if (--this.#users > 0 || this.#timer === null) return;
      clearInterval(this.#timer);
      this.#timer = null;
    };
  };
}

export const minute = new Minute();
