// The `Transport` `@codemirror/lsp-client` talks through (W4-10; ide-program "How the
// CodeMirror client talks to a server Monolith hosts"): `send` is `lsp_send`, and the host's
// channel delivers one LSP body per `ArrayBuffer`. No socket, no port, no MCP.
//
// - Order: each `lsp_send` waits for the one before it, so a large `didOpen` cannot be
//   overtaken by the `didChange` after it (IPC calls are otherwise free to race).
// - Requests from the server (`workspace/applyEdit`, `window/showDocument`, …) never reach the
//   client: lsp-client would answer them "method not found". They go to Monolith's own
//   handler (requests.ts), which decides from the user's actions alone: an unsolicited edit
//   is answered `applied: false`, and nothing a server asks for runs without a click.

import type { Transport } from '@codemirror/lsp-client';
import { i18n } from '$lib/i18n/index.svelte';
import type { CommandError } from '$lib/runtime/types';
import type { LspHostPort } from './port';
import { REQUEST_FAILED, ResponseError } from './protocol';

/** Answers one request from the server; throw a `ResponseError` to answer with an error. */
export type ServerRequestHandler = (method: string, params: unknown) => Promise<unknown>;

interface RequestMessage {
  id: number | string;
  method: string;
  params?: unknown;
}

function isRequest(v: unknown): v is RequestMessage {
  return (
    typeof v === 'object' &&
    v !== null &&
    'id' in v &&
    'method' in v &&
    typeof (v as RequestMessage).method === 'string'
  );
}

export class HostTransport implements Transport {
  readonly hostId: string;
  readonly #port: LspHostPort;
  readonly #handlers = new Set<(message: string) => void>();
  readonly #decoder = new TextDecoder();
  readonly #onRequest: ServerRequestHandler;
  readonly #onSendError: (error: CommandError) => void;
  readonly #onSent: (message: string) => void;
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(
    hostId: string,
    port: LspHostPort,
    onRequest: ServerRequestHandler,
    onSendError: (error: CommandError) => void = () => undefined,
    /** Hears every message that goes out (the diagnostics follow the files the server is told of). */
    onSent: (message: string) => void = () => undefined,
  ) {
    this.hostId = hostId;
    this.#port = port;
    this.#onRequest = onRequest;
    this.#onSendError = onSendError;
    this.#onSent = onSent;
  }

  get closed(): boolean {
    return this.#closed;
  }

  send(message: string): void {
    if (this.#closed) throw new Error(i18n.t('lsp.msg.notRunning'));
    this.#onSent(message);
    this.#queue = this.#queue
      .then(() => this.#port.send(this.hostId, message))
      .then((r) => {
        if (r.status === 'error') this.#onSendError(r.error);
      })
      .catch(() => undefined);
  }

  /** Resolves once every message sent so far reached the host. */
  flushed(): Promise<void> {
    return this.#queue.then(() => undefined);
  }

  subscribe(handler: (message: string) => void): void {
    this.#handlers.add(handler);
  }

  unsubscribe(handler: (message: string) => void): void {
    this.#handlers.delete(handler);
  }

  /** One body from the host's channel (in order). */
  receive(body: ArrayBuffer | string): void {
    if (this.#closed) return;
    const text = typeof body === 'string' ? body : this.#decoder.decode(body);
    // Only a message naming a method can be a request; responses go straight through.
    if (text.includes('"method"')) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return;
      }
      if (isRequest(value)) {
        void this.#answer(value);
        return;
      }
    }
    for (const h of this.#handlers) h(text);
  }

  async #answer(request: RequestMessage): Promise<void> {
    let reply: unknown;
    try {
      const result = await this.#onRequest(request.method, request.params);
      reply = { jsonrpc: '2.0', id: request.id, result: result ?? null };
    } catch (e) {
      const code = e instanceof ResponseError ? e.code : REQUEST_FAILED;
      const message = e instanceof Error ? e.message : String(e);
      reply = { jsonrpc: '2.0', id: request.id, error: { code, message } };
    }
    if (!this.#closed) this.send(JSON.stringify(reply));
  }

  /** The server ended or is being stopped: nothing more goes out or comes in. */
  close(): void {
    this.#closed = true;
    this.#handlers.clear();
  }
}
