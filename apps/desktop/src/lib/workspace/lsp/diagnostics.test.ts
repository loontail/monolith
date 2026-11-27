// A server's pushed and pulled diagnostics (files-editor.md 2.15; LSP 3.17): pulled a moment after
// the server is told of a file, only from a server that offers it, both lists shown together, an
// unchanged answer keeps what is shown, an older answer says nothing, a closed file's pulled list goes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DiagnosticReport, ServerDiagnostics, toldOf } from './diagnostics';
import type { Diagnostic } from './protocol';

const at = (line: number, message: string): Diagnostic => ({
  range: { start: { line, character: 0 }, end: { line, character: 1 } },
  severity: 2,
  message,
});

const notify = (method: string, uri: string) =>
  JSON.stringify({ jsonrpc: '2.0', method, params: { textDocument: { uri, version: 1 } } });

function world(pulls = true) {
  const shown: { uri: string; messages: string[]; version: number | null }[] = [];
  const asked: { uri: string; previous: string | null }[] = [];
  let answer: (uri: string) => DiagnosticReport | null = () => ({
    kind: 'full',
    resultId: 'r1',
    items: [at(1, 'pulled')],
  });
  const d = new ServerDiagnostics({
    pulls: () => pulls,
    ask: async (uri, previous) => {
      asked.push({ uri, previous });
      return answer(uri);
    },
    deliver: (uri, list, version) => shown.push({ uri, messages: list.map((x) => x.message), version }),
    delayMs: 300,
  });
  return {
    d,
    shown,
    asked,
    answer: (f: typeof answer) => (answer = f),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('what the client tells the server', () => {
  it('is read from the head of the message, the file unescaped', () => {
    expect(toldOf(notify('textDocument/didOpen', 'file:///c%3A/a/b.svelte'))).toEqual({
      what: 'open',
      uri: 'file:///c%3A/a/b.svelte',
    });
    expect(toldOf(notify('textDocument/didChange', 'file:///c:/x"y.ts'))?.uri).toBe('file:///c:/x"y.ts');
    expect(toldOf(notify('textDocument/didClose', 'file:///a'))?.what).toBe('close');
    expect(
      toldOf(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'textDocument/hover', params: {} })),
    ).toBeNull();
    expect(toldOf('not json')).toBeNull();
  });
});

describe('pulled diagnostics', () => {
  it('are asked for a moment after the last change, with the last result, and shown with the pushed ones', async () => {
    const w = world();
    w.d.pushed('file:///a', [at(0, 'pushed')], 3);
    expect(w.shown.at(-1)).toEqual({ uri: 'file:///a', messages: ['pushed'], version: 3 });
    w.d.sent(notify('textDocument/didOpen', 'file:///a'));
    w.d.sent(notify('textDocument/didChange', 'file:///a'));
    await vi.advanceTimersByTimeAsync(299);
    expect(w.asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.asked).toEqual([{ uri: 'file:///a', previous: null }]);
    expect(w.shown.at(-1)).toEqual({ uri: 'file:///a', messages: ['pushed', 'pulled'], version: 3 });
    // A new push replaces only the pushed part.
    w.d.pushed('file:///a', [], 4);
    expect(w.shown.at(-1)?.messages).toEqual(['pulled']);
    // Unchanged: what is shown stays, and the result id goes back.
    w.answer(() => ({ kind: 'unchanged', resultId: 'r1' }));
    const before = w.shown.length;
    w.d.sent(notify('textDocument/didSave', 'file:///a'));
    await vi.advanceTimersByTimeAsync(300);
    expect(w.asked.at(-1)).toEqual({ uri: 'file:///a', previous: 'r1' });
    expect(w.shown).toHaveLength(before);
  });

  it('are never asked of a server that does not offer them', async () => {
    const w = world(false);
    w.d.sent(notify('textDocument/didOpen', 'file:///a'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.asked).toEqual([]);
  });

  it('of a closed file go, and an answer that comes after the close says nothing', async () => {
    const w = world();
    let release: (r: DiagnosticReport) => void = () => undefined;
    w.d.sent(notify('textDocument/didOpen', 'file:///a'));
    await vi.advanceTimersByTimeAsync(300);
    expect(w.shown.at(-1)?.messages).toEqual(['pulled']);
    w.answer(() => null);
    w.d.sent(notify('textDocument/didClose', 'file:///a'));
    expect(w.shown.at(-1)?.messages).toEqual([]);
    // A late answer to an ask made before the close.
    w.answer(() => new Promise<DiagnosticReport>((r) => (release = r)) as never);
    const late = w.d.pull('file:///a');
    w.d.sent(notify('textDocument/didClose', 'file:///a'));
    release({ kind: 'full', items: [at(2, 'late')] });
    await late;
    expect(w.shown.at(-1)?.messages).toEqual([]);
  });

  it('are asked again on the server’s refresh, and nothing waits once it ended', async () => {
    const w = world();
    w.d.sent(notify('textDocument/didOpen', 'file:///a'));
    await vi.advanceTimersByTimeAsync(300);
    w.d.refresh();
    await vi.advanceTimersByTimeAsync(300);
    expect(w.asked).toHaveLength(2);
    w.d.sent(notify('textDocument/didChange', 'file:///a'));
    w.d.clear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.asked).toHaveLength(2);
  });
});
