// Refines a plain line diff off the main thread (CU-21): one shared worker, one answer per
// edit, kept for as long as the edit's diff object lives. Without workers (tests, a worker
// that failed) the plain diff simply stays.

import type { DiffLine, EditDiff } from '$lib/cards/diff';
import type { DiffReply, DiffRequest } from './worker';

let worker: Worker | null | undefined;
let next = 0;
const waiting = new Map<number, (lines: DiffLine[] | null) => void>();
// Keyed by the texts' object, which copies of the diff (a view's relative paths) share.
const done = new WeakMap<object, Promise<DiffLine[] | null>>();

function shared(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker =
      typeof Worker === 'function'
        ? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'diff' })
        : null;
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<DiffReply>) => {
      waiting.get(e.data.id)?.(e.data.lines);
      waiting.delete(e.data.id);
    };
    worker.onerror = () => {
      // A broken worker: every edit keeps its plain diff.
      for (const resolve of waiting.values()) resolve(null);
      waiting.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/** The compared lines of a plain diff, or null when there is nothing to refine or no worker. */
export function refine(diff: EditDiff): Promise<DiffLine[] | null> {
  const source = diff.refine;
  if (!source) return Promise.resolve(null);
  const known = done.get(source);
  if (known) return known;
  const w = shared();
  const promise = !w
    ? Promise.resolve(null)
    : new Promise<DiffLine[] | null>((resolve) => {
        const id = ++next;
        waiting.set(id, resolve);
        w.postMessage({ id, old: source.old, new: source.new } satisfies DiffRequest);
      });
  done.set(source, promise);
  return promise;
}
