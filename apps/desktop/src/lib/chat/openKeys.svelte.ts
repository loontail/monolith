// What is opened in a conversation: lines of work, steps, withdrawn answers, by their keys. Each key
// is followed on its own, so opening one line does not make the rows of another turn anew.
//
// A key's state is made when it is first opened (a click, never while rows are made: state made
// inside a derived is not followed by it). Until then a reader follows the key's bucket, and
// opening a key wakes only the readers of its bucket.

const BUCKETS = 64;

class Flag {
  on = $state(false);
}

class Bucket {
  version = $state(0);
}

function bucketOf(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return (h >>> 0) % BUCKETS;
}

export class OpenKeys {
  // Bookkeeping: the flags and buckets are the state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #flags = new Map<string, Flag>();
  readonly #buckets = Array.from({ length: BUCKETS }, () => new Bucket());

  has(key: string): boolean {
    const flag = this.#flags.get(key);
    if (flag) return flag.on;
    void (this.#buckets[bucketOf(key)] as Bucket).version;
    return false;
  }

  set(key: string, on: boolean): void {
    const flag = this.#flags.get(key);
    if (flag) {
      flag.on = on;
      return;
    }
    if (!on) return;
    const made = new Flag();
    made.on = true;
    this.#flags.set(key, made);
    (this.#buckets[bucketOf(key)] as Bucket).version++;
  }

  /** Opens what is closed; `keys` are several of one thing: it is open when one of them is. */
  toggle(keys: readonly string[]): boolean {
    const on = !keys.some((key) => this.has(key));
    if (on) {
      if (keys[0] !== undefined) this.set(keys[0], true);
    } else for (const key of keys) this.set(key, false);
    return on;
  }
}
