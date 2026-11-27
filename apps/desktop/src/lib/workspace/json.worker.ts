// The JSON viewer's worker (W3-06b): parses the file once and keeps the value here; the
// view asks for one node's children at a time. Nothing in the text is evaluated. `handle`
// is the whole job, so tests and the no-worker fallback call it directly.

import {
  childrenOf,
  expandAll,
  filterTree,
  parseJson,
  type JsonRequest,
  type JsonResponse,
} from './jsonTree';

export interface JsonState {
  root: unknown;
}

export function handle(state: JsonState, req: JsonRequest): JsonResponse {
  if (req.op === 'parse') {
    const parsed = parseJson(req.text, req.jsonc);
    state.root = parsed.value;
    return { id: req.id, op: 'parse', result: parsed.result };
  }
  if (req.op === 'expandAll') return { id: req.id, op: 'tree', view: expandAll(state.root) };
  if (req.op === 'filter') return { id: req.id, op: 'tree', view: filterTree(state.root, req.query) };
  return { id: req.id, op: 'children', page: childrenOf(state.root, req.path, req.start, req.count) };
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<JsonRequest>) => void) | null;
  postMessage(reply: JsonResponse): void;
}

// Inside a worker only (not on a page or in tests).
const scope = globalThis as unknown as WorkerScope;
if ('WorkerGlobalScope' in globalThis) {
  const state: JsonState = { root: undefined };
  scope.onmessage = (e) => scope.postMessage(handle(state, e.data));
}
