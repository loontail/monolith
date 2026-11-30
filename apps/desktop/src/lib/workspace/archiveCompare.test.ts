import { describe, expect, it } from 'vitest';
import { type Compared, compareSides, sameBytes } from './archiveCompare';

/** An entry as `preview_archive_entry` frames it: its header's length, the header, the bytes. */
function frame(header: object, body: Uint8Array): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + body.length);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(body, 4 + head.length);
  return out.buffer;
}

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const err = (code: string) => ({ status: 'error' as const, error: { code, message: '' } });
const bytes = (s: string) => new TextEncoder().encode(s);

/** A port with one entry and one file on disk. */
function api(o: {
  entry: { view: 'text' | 'hex'; body: Uint8Array } | { error: string };
  text?: string | { error: string };
  disk?: Uint8Array;
}) {
  const asked: string[] = [];
  return {
    asked,
    port: {
      previewArchiveEntry: async (_root: string, path: string, index: number) => {
        asked.push(`entry ${path}|${index}`);
        return 'error' in o.entry
          ? err(o.entry.error)
          : ok(
              frame(
                { view: o.entry.view, encoding: o.entry.view === 'text' ? 'utf-8' : null, mime: '' },
                o.entry.body,
              ),
            );
      },
      fsReadText: async (_root: string, path: string) => {
        asked.push(`text ${path}`);
        if (typeof o.text === 'string') return ok({ text: o.text });
        return err(o.text?.error ?? 'binary');
      },
      fsStat: async () => ok([{ path: 'x', stat: { size: o.disk?.length ?? 0 } }]),
      fsReadRange: async () => ok((o.disk ?? new Uint8Array()).slice().buffer),
    } as never,
  };
}

const pair = { entry: 3, path: 'out/README.md' };
const run = (a: ReturnType<typeof api>): Promise<Compared> =>
  compareSides(a.port, { root: 'r1', path: 'a.zip' }, 'r2', pair);

describe('Compare of a taken name', () => {
  it('puts two texts side by side and says when they are the same', async () => {
    const a = api({ entry: { view: 'text', body: bytes('# old\n') }, text: '# new\n' });
    expect(await run(a)).toEqual({ kind: 'text', a: '# old\n', b: '# new\n', same: false });
    expect(a.asked).toEqual(['entry a.zip|3', 'text out/README.md']);
    const same = api({ entry: { view: 'text', body: bytes('x') }, text: 'x' });
    expect(await run(same)).toMatchObject({ kind: 'text', same: true });
  });

  it('compares files that are not text by their sizes and bytes', async () => {
    const one = new Uint8Array([0, 1, 2, 3]);
    expect(await run(api({ entry: { view: 'hex', body: one }, disk: one }))).toEqual({
      kind: 'bytes',
      a: 4,
      b: 4,
      same: true,
    });
    const other = new Uint8Array([0, 1, 2, 9]);
    expect(await run(api({ entry: { view: 'hex', body: one }, disk: other }))).toMatchObject({ same: false });
    expect(await run(api({ entry: { view: 'hex', body: one }, disk: new Uint8Array(2) }))).toEqual({
      kind: 'bytes',
      a: 4,
      b: 2,
      same: false,
    });
  });

  it('says why it cannot compare', async () => {
    expect(await run(api({ entry: { error: 'encrypted' }, text: 'x' }))).toEqual({
      kind: 'failed',
      code: 'encrypted',
    });
    expect(await run(api({ entry: { view: 'text', body: bytes('x') }, text: { error: 'denied' } }))).toEqual({
      kind: 'failed',
      code: 'denied',
    });
  });

  it('knows the same bytes', () => {
    expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1]))).toBe(false);
  });
});
