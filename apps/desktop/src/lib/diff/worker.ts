// The diff worker (CU-21): the longest common subsequence of an edit that is too big for the
// main thread (more than MAX_SYNC_CELLS line pairs, at most MAX_DIFF_CELLS). It gets the two
// texts of a request and answers with its lines; it reads nothing else and sends nothing
// anywhere. `handle` is the whole job, so tests call it without a worker.

import { diffLines, MAX_DIFF_CELLS, type DiffLine } from '$lib/cards/diff';

export interface DiffRequest {
  id: number;
  old: string;
  new: string;
}

export interface DiffReply {
  id: number;
  lines: DiffLine[];
}

export function handle(req: DiffRequest): DiffReply {
  return { id: req.id, lines: diffLines(req.old, req.new, MAX_DIFF_CELLS) };
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<DiffRequest>) => void) | null;
  postMessage(reply: DiffReply): void;
}

// Inside a worker only (not on a page or in tests).
const scope = globalThis as unknown as WorkerScope;
if ('WorkerGlobalScope' in globalThis) {
  scope.onmessage = (e) => scope.postMessage(handle(e.data));
}
