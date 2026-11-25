// One JSON viewer's worker (W3-06b): a worker per open viewer, ended with it. Without
// workers (tests, a worker that failed) the same job runs on the page.

import { handle, type JsonState } from './json.worker';
import type { ChildPage, JsonPath, JsonRequest, JsonResponse, ParseResult, TreeView } from './jsonTree';

type Body<R> = R extends JsonRequest ? Omit<R, 'id'> : never;

export class JsonClient {
  #worker: Worker | null = null;
  #local: JsonState = { root: undefined };
  #next = 0;
  #waiting = new Map<number, (r: JsonResponse) => void>();

  constructor() {
    try {
      this.#worker =
        typeof Worker === 'function'
          ? new Worker(new URL('./json.worker.ts', import.meta.url), { type: 'module', name: 'json' })
          : null;
    } catch {
      this.#worker = null;
    }
    if (this.#worker) {
      this.#worker.onmessage = (e: MessageEvent<JsonResponse>) => {
        this.#waiting.get(e.data.id)?.(e.data);
        this.#waiting.delete(e.data.id);
      };
      this.#worker.onerror = () => {
        this.#worker?.terminate();
        this.#worker = null;
      };
    }
  }

  #ask(body: Body<JsonRequest>): Promise<JsonResponse> {
    const req = { ...body, id: ++this.#next } as JsonRequest;
    const w = this.#worker;
    if (!w) return Promise.resolve(handle(this.#local, req));
    return new Promise((resolve) => {
      this.#waiting.set(req.id, resolve);
      w.postMessage(req);
    });
  }

  async parse(text: string, jsonc: boolean): Promise<ParseResult> {
    const r = await this.#ask({ op: 'parse', text, jsonc });
    return r.op === 'parse' ? r.result : { ok: false, message: 'no answer', line: null, column: null };
  }

  async children(path: JsonPath, start: number, count: number): Promise<ChildPage> {
    const r = await this.#ask({ op: 'children', path, start, count });
    return r.op === 'children' ? r.page : { items: [], total: 0 };
  }

  /** Every node's first page of children, as far as `EXPAND_CAP` reaches. */
  async expandAll(): Promise<TreeView> {
    const r = await this.#ask({ op: 'expandAll' });
    return r.op === 'tree' ? r.view : { kids: {}, count: 0, cut: false };
  }

  /** The nodes that hold `query`, and the way to them. */
  async filter(query: string): Promise<TreeView> {
    const r = await this.#ask({ op: 'filter', query });
    return r.op === 'tree' ? r.view : { kids: {}, count: 0, cut: false };
  }

  close(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#waiting.clear();
  }
}
