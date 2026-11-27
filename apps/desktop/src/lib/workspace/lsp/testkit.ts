// Test helpers for the LSP client (W4-10; tests only, never imported by the app): fake-lsp
// (crates/fake-lsp) as a process behind the `LspHostPort`, with the Content-Length framing
// the Rust host does in production, and one ArrayBuffer per message on the "channel".
//
// `fakeLspExe()` finds the workspace build (the gate runs cargo-test before js-test; alone,
// `cargo build -p fake-lsp` makes it). Tests that need it skip when it is missing.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Result } from '$lib/runtime/types';
import type { HostEvent, HostInfo, LaunchPreview, LspFolder, LspHostPort } from './port';

export function fakeLspExe(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, '../../../../../..');
  const target = process.env.CARGO_TARGET_DIR ?? join(root, 'target');
  const exe = join(target, 'debug', process.platform === 'win32' ? 'fake-lsp.exe' : 'fake-lsp');
  return existsSync(exe) ? exe : null;
}

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const error = (code: string, message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

export interface FakePortOptions {
  exe: string;
  args?: string[];
  trusted?: boolean;
  /** The program lies in the folder: it waits for the Review (`confirm`). */
  local?: boolean;
  confirmed?: boolean;
  /** The folder the server runs in. */
  folder: string;
  name?: string;
  /** Delay before each send resolves (an ordering test). */
  sendDelay?: (message: string) => number;
  /** The first start attaches to a server that already runs (the webview reloaded). */
  attachFirst?: boolean;
}

/** fake-lsp behind the host port. `starts` counts spawned processes. */
export class FakeLspPort implements LspHostPort {
  starts = 0;
  confirms = 0;
  previews = 0;
  trusted: boolean;
  confirmed: boolean;
  readonly sent: string[] = [];
  /** Every body from the server, as text, in arrival order. */
  readonly received: string[] = [];
  #disposed = false;
  readonly #o: FakePortOptions;
  readonly #procs = new Map<string, ChildProcessWithoutNullStreams>();
  #next = 0;

  constructor(o: FakePortOptions) {
    this.#o = o;
    this.trusted = o.trusted ?? true;
    this.confirmed = o.confirmed ?? false;
  }

  launchPreview(): LaunchPreview {
    return {
      launch: {
        server: 'custom',
        name: this.#o.name ?? 'fake-lsp',
        program: this.#o.exe,
        args: this.#o.args ?? [],
        envAdditions: [],
        version: null,
        source: 'found',
      },
      fingerprint: `fp:${(this.#o.args ?? []).join(' ')}`,
      folder: this.#o.folder,
      trusted: this.trusted,
      confirmed: this.confirmed,
      projectLocal: this.#o.local === true,
      needsConfirm: this.#o.local === true && !this.confirmed,
    };
  }

  async preview(): Promise<Result<LaunchPreview>> {
    this.previews++;
    return ok(this.launchPreview());
  }

  async confirm(_language: string, _folder: LspFolder, fingerprint: string): Promise<Result<LaunchPreview>> {
    this.confirms++;
    if (!this.trusted) return error('trustRequired', 'not trusted');
    if (fingerprint !== this.launchPreview().fingerprint) return error('launchChanged', 'changed');
    if (this.#o.local !== true) return error('notNeeded', 'not needed');
    this.confirmed = true;
    return ok(this.launchPreview());
  }

  async start(
    _language: string,
    _folder: LspFolder,
    onMessage: (body: ArrayBuffer) => void,
    onEvent: (event: HostEvent) => void,
  ): Promise<Result<HostInfo>> {
    if (!this.trusted) return error('trustRequired', 'not trusted');
    if (this.launchPreview().needsConfirm) return error('confirmationNeeded', 'not confirmed');
    if (this.#disposed) return error('spawnFailed', 'the test is over');
    this.starts++;
    const hostId = `lsp-${++this.#next}`;
    const child = spawn(this.#o.exe, this.#o.args ?? [], { cwd: this.#o.folder, stdio: 'pipe' });
    this.#procs.set(hostId, child);
    let buffer = Buffer.alloc(0);
    child.stdout.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const head = buffer.indexOf('\r\n\r\n');
        if (head < 0) break;
        const m = /content-length:\s*(\d+)/iu.exec(buffer.subarray(0, head).toString());
        const length = Number(m?.[1] ?? 0);
        const start = head + 4;
        if (buffer.length < start + length) break;
        const body = buffer.subarray(start, start + length);
        buffer = buffer.subarray(start + length);
        const copy = new ArrayBuffer(body.length);
        new Uint8Array(copy).set(body);
        this.received.push(body.toString());
        onMessage(copy);
      }
    });
    child.on('exit', (code) => onEvent({ kind: 'exited', code }));
    const attached = this.#o.attachFirst === true && this.starts === 1;
    return ok({ hostId, launch: this.launchPreview().launch, attached });
  }

  async send(hostId: string, message: string): Promise<Result<null>> {
    const child = this.#procs.get(hostId);
    if (!child || child.exitCode !== null) return error('notRunning', 'not running');
    const delay = this.#o.sendDelay?.(message) ?? 0;
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    this.sent.push(message);
    const body = Buffer.from(message, 'utf8');
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
    return ok(null);
  }

  async stop(hostId: string): Promise<Result<null>> {
    const child = this.#procs.get(hostId);
    this.#procs.delete(hostId);
    if (!child || child.exitCode !== null) return ok(null);
    await new Promise<void>((r) => {
      const timer = setTimeout(() => child.kill(), 2000);
      child.on('exit', () => {
        clearTimeout(timer);
        r();
      });
      child.stdin.end();
    });
    return ok(null);
  }

  async output(): Promise<Result<string>> {
    return ok('');
  }

  /** Ends every process (afterEach); nothing starts afterwards. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    for (const id of [...this.#procs.keys()]) await this.stop(id);
  }
}

/** Polls until `check` is true (real processes answer when they answer). */
export async function until(what: string, check: () => boolean, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
