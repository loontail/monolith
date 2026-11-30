// The model page's worker: one per opened file. It reads, parses, checks and
// draws, all off the page's thread, so a file that loops or exhausts a parser costs this worker
// and nothing else: the page ends it when it takes too long or the tab closes. Its policy is
// the page's own, from its own script response (no network but the page's folder and the one
// capability address of a large file).

import { Draco } from './draco';
import { Ktx2 } from './ktx2';
import { ModelError } from './limits';
import { asModelError, loadModel, type LoadHost } from './load';
import { Viewer } from './viewer';
import type { FromWorker, ToWorker } from './wire';

// The DOM library has no worker scope: the two members used here.
const scope = self as unknown as Pick<Worker, 'postMessage' | 'addEventListener'>;
function post(message: FromWorker): void {
  scope.postMessage(message);
}

// Loaders warn about each odd line of a file: a file of nothing else would fill the console's
// memory. The first few say enough.
let said = 0;
for (const name of ['log', 'info', 'debug', 'warn', 'error'] as const) {
  const real = console[name].bind(console);
  console[name] = (...args: unknown[]) => {
    said += 1;
    if (said <= 20) real(...args.map((a) => (typeof a === 'string' ? a.slice(0, 200) : typeof a)));
  };
}

/** fsproto's Range parts (a capability URL answers at most 1 MiB per request). */
const PART = 1 << 20;
const PARALLEL = 4;

async function readUrl(url: string, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let next = 0;
  const reader = async () => {
    for (;;) {
      const at = next;
      if (at >= size) return;
      next += PART;
      const to = Math.min(size, at + PART);
      const r = await fetch(url, {
        headers: { Range: `bytes=${at}-${to - 1}` },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (r.status !== 206) throw new ModelError('unreadable', `range ${r.status}`);
      out.set(new Uint8Array(await r.arrayBuffer()).subarray(0, to - at), at);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, reader));
  return out;
}

const asked = new Map<number, (data: ArrayBuffer | null) => void>();
let nextReq = 1;
function ask(path: string): Promise<ArrayBuffer | null> {
  return new Promise((resolve) => {
    const req = nextReq++;
    asked.set(req, resolve);
    post({ type: 'resource', req, path });
  });
}

let viewer: Viewer | null = null;

function fail(e: unknown): void {
  const error = asModelError(e);
  post({ type: 'failed', error: error.kind, limit: error.limit });
}

async function open(m: Extract<ToWorker, { type: 'open' }>): Promise<void> {
  try {
    viewer = new Viewer(
      m.canvas,
      {
        shown: () => post({ type: 'shown' }),
        failed: (why) => fail(new ModelError(why, why)),
        view: (view) => post({ type: 'view', view }),
        camera: (theta, phi) => post({ type: 'camera', theta, phi }),
      },
      m.tones,
    );
    viewer.theme(m.theme);
    viewer.resize(m.width, m.height, m.dpr);
  } catch {
    // Without WebGL the file's facts still show.
    viewer = null;
  }
  const basis = new Ktx2(viewer?.compression() ?? { bptc: false, s3tc: false });
  const host: LoadHost = {
    ask,
    draco: new Draco(),
    decoder: {
      bitmap: (blob, flipY) =>
        createImageBitmap(blob, {
          imageOrientation: flipY ? 'flipY' : 'from-image',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        }),
      pixels: (data, width, height, flipY) =>
        createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height), {
          imageOrientation: flipY ? 'flipY' : 'from-image',
          premultiplyAlpha: 'none',
        }),
      ktx2: (bytes) => basis.texture(bytes),
    },
  };
  const bytes = m.data !== null ? new Uint8Array(m.data) : await readUrl(m.url ?? '', m.size);
  const loaded = await loadModel(m.name, bytes, host);
  const { summary } = loaded;
  const size = summary.box.max.clone().sub(summary.box.min);
  post({ type: 'notes', notes: loaded.notes });
  const stats = (grid: number): FromWorker => ({
    type: 'model',
    stats: {
      format: loaded.format,
      triangles: summary.triangles,
      vertices: summary.vertices,
      points: summary.points,
      meshes: summary.meshes,
      materials: summary.materials,
      textures: summary.textures,
      size: [size.x, size.y, size.z],
      metersPerUnit: loaded.metersPerUnit,
      grid,
      noted: loaded.notes.length,
      dropped: summary.dropped,
    },
  });
  if (!viewer) {
    post(stats(0));
    throw new ModelError('noWebgl', 'no WebGL');
  }
  await viewer.show(loaded);
  post(stats(viewer.step));
}

scope.addEventListener('message', (event: MessageEvent<ToWorker>) => {
  const m = event.data;
  switch (m.type) {
    case 'open':
      open(m).catch(fail);
      return;
    case 'resource': {
      const resolve = asked.get(m.req);
      asked.delete(m.req);
      resolve?.(m.data);
      return;
    }
    case 'resize':
      viewer?.resize(m.width, m.height, m.dpr);
      return;
    case 'theme':
      viewer?.theme(m.theme, m.tones);
      return;
    case 'command':
      viewer?.command(m.command);
      return;
    case 'orbit':
      viewer?.turn(m.dx, m.dy);
      return;
    case 'pan':
      viewer?.pan(m.dx, m.dy);
      return;
    case 'dolly':
      viewer?.dolly(m.factor);
      return;
  }
});
