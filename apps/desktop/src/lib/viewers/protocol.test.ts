// The viewer frames' message schema: versions, types, caps and the checks that keep
// a frame from steering the parent.

import { describe, expect, it } from 'vitest';
import {
  BUFFER_CAP,
  isCapabilityUrl,
  isOpenableLink,
  isResourcePath,
  parseFromFrame,
  parseToFrame,
  RESOURCE_MAX,
} from './protocol';
import { PAGE_URL, VIEW_ORIGIN } from './frames.svelte';

const CAP = 'http://monolith-fs.localhost/c/0123456789abcdef0123456789abcdef';

function open(extra: Record<string, unknown> = {}) {
  return {
    v: 1,
    type: 'open',
    doc: 3,
    name: 'spec.pdf',
    size: 10,
    theme: 'dark',
    state: null,
    data: new ArrayBuffer(10),
    url: null,
    ...extra,
  };
}

describe('the parent to frame messages', () => {
  it('reads an open with bytes or a capability URL, never both or neither', () => {
    expect(parseToFrame(open())).toMatchObject({ type: 'open', doc: 3, name: 'spec.pdf' });
    expect(parseToFrame(open({ data: null, url: CAP }))).toMatchObject({ url: CAP, data: null });
    expect(parseToFrame(open({ url: CAP }))).toBeNull();
    expect(parseToFrame(open({ data: null }))).toBeNull();
    expect(parseToFrame(open({ state: { page: 4, scale: 'page-width' } }))?.type).toBe('open');
  });

  it('refuses other versions, types, shapes and oversized values', () => {
    expect(parseToFrame({ ...open(), v: 2 })).toBeNull();
    expect(parseToFrame({ v: 1, type: 'eval', code: '1' })).toBeNull();
    expect(parseToFrame(null)).toBeNull();
    expect(parseToFrame('open')).toBeNull();
    expect(parseToFrame([open()])).toBeNull();
    expect(parseToFrame(open({ name: 'x'.repeat(256) }))).toBeNull();
    expect(parseToFrame(open({ doc: -1 }))).toBeNull();
    expect(parseToFrame(open({ doc: 1.5 }))).toBeNull();
    expect(parseToFrame(open({ theme: 'neon' }))).toBeNull();
    expect(parseToFrame(open({ theme: undefined }))).toBeNull();
    // A palette is no part of the look any more: what a parent may still say of one is not passed on.
    expect(parseToFrame(open({ palette: 'midnight' }))).not.toHaveProperty('palette');
    expect(parseToFrame(open({ data: new Uint8Array(4) }))).toBeNull();
    expect(parseToFrame(open({ state: { page: 0, scale: '1' } }))).toBeNull();
    expect(parseToFrame(open({ state: { page: 1, scale: 'javascript:1' } }))).toBeNull();
    // The same protocol as macOS and Linux serve it.
    expect(isCapabilityUrl('monolith-fs://localhost/c/0123456789abcdef0123456789abcdef')).toBe(true);
    // A capability URL exactly as the core makes it.
    for (const url of [
      'http://monolith-fs.localhost/r/token/secret.pdf',
      'http://evil.example/c/0123456789abcdef0123456789abcdef',
      `${CAP}?x=1`,
      'https://monolith-fs.localhost/c/0123456789abcdef0123456789abcdef',
      'monolith-fs://evil/c/0123456789abcdef0123456789abcdef',
      'monolith-view://localhost/c/0123456789abcdef0123456789abcdef',
    ]) {
      expect(isCapabilityUrl(url), url).toBe(false);
      expect(parseToFrame(open({ data: null, url })), url).toBeNull();
    }
  });

  it('caps transferred buffers', () => {
    // Zero-filled pages are only reserved, so this costs no real memory.
    expect(parseToFrame(open({ data: new ArrayBuffer(BUFFER_CAP + 1) }))).toBeNull();
    expect(parseToFrame(open({ data: new ArrayBuffer(100 * 1024 * 1024) }))?.type).toBe('open');
    // A look-alike is not a buffer.
    expect(parseToFrame(open({ data: { byteLength: 10 } }))).toBeNull();
    const res = { v: 1, type: 'resource', doc: 1, req: 2, mime: 'image/png', data: new ArrayBuffer(4) };
    expect(parseToFrame(res)).toMatchObject({ type: 'resource', req: 2 });
    expect(parseToFrame({ ...res, data: null })).toMatchObject({ data: null });
    expect(RESOURCE_MAX).toBeLessThan(BUFFER_CAP);
  });

  it('reads commands with bounded values', () => {
    const cmd = (command: unknown) => parseToFrame({ v: 1, type: 'command', doc: 1, command });
    expect(cmd({ name: 'zoom', to: 'in' })).not.toBeNull();
    expect(cmd({ name: 'zoom', to: 1.5 })).not.toBeNull();
    expect(cmd({ name: 'zoom', to: 1000 })).toBeNull();
    expect(cmd({ name: 'page', page: 3 })).not.toBeNull();
    expect(cmd({ name: 'page', page: 0 })).toBeNull();
    expect(cmd({ name: 'find', query: 'x', previous: false, again: true })).not.toBeNull();
    expect(cmd({ name: 'find', query: 'x'.repeat(600), previous: false, again: true })).toBeNull();
    expect(cmd({ name: 'print' })).toBeNull();
  });

  it('reads the 3D page’s commands', () => {
    const cmd = (command: unknown) => parseToFrame({ v: 1, type: 'command', doc: 1, command });
    expect(cmd({ name: 'fit' })).toMatchObject({ command: { name: 'fit' } });
    for (const name of ['wireframe', 'grid', 'axes']) {
      expect(cmd({ name, on: true })).toMatchObject({ command: { name, on: true } });
      expect(cmd({ name, on: 1 })).toBeNull();
    }
    expect(cmd({ name: 'background', to: 'light' })).not.toBeNull();
    expect(cmd({ name: 'background', to: 'url(x)' })).toBeNull();
    expect(cmd({ name: 'up', axis: 'z' })).not.toBeNull();
    expect(cmd({ name: 'up', axis: 'x' })).toBeNull();
    expect(cmd({ name: 'notes', show: true })).not.toBeNull();
    expect(cmd({ name: 'notes' })).toBeNull();
    expect(cmd({ name: 'view', x: 1, y: 1, z: -1 })).toMatchObject({
      command: { name: 'view', x: 1, y: 1, z: -1 },
    });
    for (const bad of [
      { x: 0, y: 0, z: 0 },
      { x: 2, y: 0, z: 0 },
      { x: 0.5, y: 0, z: 0 },
      { x: '1', y: 0, z: 0 },
      { x: 1, y: 0 },
    ])
      expect(cmd({ name: 'view', ...bad }), JSON.stringify(bad)).toBeNull();
  });

  it('reads a change of the look: a theme', () => {
    expect(parseToFrame({ v: 1, type: 'theme', theme: 'light' })).toEqual({
      v: 1,
      type: 'theme',
      theme: 'light',
    });
    expect(parseToFrame({ v: 1, type: 'theme', theme: 'dark', palette: 'ember' })).toEqual({
      v: 1,
      type: 'theme',
      theme: 'dark',
    });
    expect(parseToFrame({ v: 1, type: 'theme' })).toBeNull();
    expect(parseToFrame({ v: 1, type: 'theme', theme: 'black' })).toBeNull();
  });
});

describe('the frame to parent messages', () => {
  it('reads what the toolbar shows: numbers and known states only', () => {
    expect(parseFromFrame({ v: 1, type: 'ready', page: 'pdf' })).toEqual({
      v: 1,
      type: 'ready',
      page: 'pdf',
    });
    expect(parseFromFrame({ v: 1, type: 'ready', page: 'docx' })).toBeNull();
    expect(
      parseFromFrame({ v: 1, type: 'status', doc: 1, status: 'failed', error: 'invalid' }),
    ).toMatchObject({ status: 'failed', error: 'invalid' });
    expect(parseFromFrame({ v: 1, type: 'status', doc: 1, status: 'failed', error: '<b>x</b>' })).toBeNull();
    const view = {
      v: 1,
      type: 'view',
      doc: 1,
      page: 2,
      pages: 9,
      scale: 'auto',
      percent: 100,
      thumbs: false,
    };
    expect(parseFromFrame(view)).toMatchObject({ page: 2, pages: 9 });
    expect(parseFromFrame({ ...view, scale: '<img src=x>' })).toBeNull();
    expect(parseFromFrame({ ...view, pages: 1e9 })).toBeNull();
    expect(
      parseFromFrame({ v: 1, type: 'find', doc: 1, result: 'found', current: 1, total: 4 }),
    ).not.toBeNull();
    expect(parseFromFrame({ v: 1, type: 'shortcut', key: 'find' })).not.toBeNull();
    expect(parseFromFrame({ v: 1, type: 'shortcut', key: 'newChat' })).toBeNull();
    // Nothing that would ask the parent to act on its own.
    for (const type of ['invoke', 'navigate', 'write', 'prompt', 'send', 'open']) {
      expect(parseFromFrame({ v: 1, type, doc: 1 }), type).toBeNull();
    }
  });

  it('reads a model’s facts: numbers only', () => {
    const model = {
      v: 1,
      type: 'model',
      doc: 1,
      format: 'glb',
      triangles: 12,
      vertices: 24,
      points: 0,
      meshes: 1,
      materials: 1,
      textures: 0,
      size: [1, 2.5, 3],
      metersPerUnit: 1,
      grid: 0.5,
      noted: 2,
      dropped: 0,
    };
    expect(parseFromFrame(model)).toEqual(model);
    expect(parseFromFrame({ ...model, metersPerUnit: null })).toMatchObject({ metersPerUnit: null });
    expect(parseFromFrame({ ...model, extra: '<b>' }), 'unknown fields are dropped').toEqual(model);
    for (const bad of [
      { format: '<b>' },
      { format: 'dae' },
      { triangles: -1 },
      { triangles: 1.5 },
      { triangles: '12' },
      { vertices: 1e13 },
      { size: [1, 2] },
      { size: [1, 2, Number.NaN] },
      { size: [1, 2, Number.POSITIVE_INFINITY] },
      { size: ['1', 2, 3] },
      { metersPerUnit: 0 },
      { metersPerUnit: 'm' },
      { grid: -1 },
      { noted: null },
      { dropped: undefined },
    ])
      expect(parseFromFrame({ ...model, ...bad }), JSON.stringify(bad)).toBeNull();
    const view = {
      v: 1,
      type: 'modelView',
      doc: 1,
      wireframe: false,
      grid: true,
      axes: true,
      background: 'theme',
      up: 'z',
      notes: false,
    };
    expect(parseFromFrame(view)).toEqual(view);
    expect(parseFromFrame({ ...view, background: 'red' })).toBeNull();
    expect(parseFromFrame({ ...view, up: 'w' })).toBeNull();
    expect(parseFromFrame({ ...view, grid: 'yes' })).toBeNull();
    const camera = { v: 1, type: 'camera', doc: 1, theta: -2.5, phi: 1 };
    expect(parseFromFrame(camera)).toEqual(camera);
    for (const bad of [{ theta: 4 }, { phi: -0.1 }, { phi: 3.5 }, { theta: Number.NaN }, { phi: '1' }])
      expect(parseFromFrame({ ...camera, ...bad }), JSON.stringify(bad)).toBeNull();
    const limit = { v: 1, type: 'limit', doc: 1, what: 'triangles', value: 9, cap: 5 };
    expect(parseFromFrame(limit)).toEqual(limit);
    expect(parseFromFrame({ ...limit, what: 'money' })).toBeNull();
    expect(parseFromFrame({ ...limit, value: Number.POSITIVE_INFINITY })).toBeNull();
    for (const error of ['tooComplex', 'empty', 'unsupported', 'noWebgl', 'timeout'])
      expect(parseFromFrame({ v: 1, type: 'status', doc: 1, status: 'failed', error }), error).toMatchObject({
        error,
      });
  });

  it('reads links for the link dialog: web and mail only, no credentials', () => {
    const link = (url: unknown) => parseFromFrame({ v: 1, type: 'link', doc: 1, url });
    expect(link('https://example.com/a?b')).not.toBeNull();
    expect(link('mailto:someone@example.com')).not.toBeNull();
    for (const url of [
      'javascript:alert(1)',
      'file:///C:/Windows/win.ini',
      'http://user:pass@example.com/',
      'data:text/html,x',
      `https://example.com/${'x'.repeat(2100)}`,
      // The app's own hosts (pdf.js links addresses it finds in the text).
      'http://tauri.localhost/',
      'http://ipc.localhost/app_info',
      'http://monolith-fs.localhost/r/x',
      'http://monolith-view.localhost/pdf/',
      42,
    ]) {
      expect(isOpenableLink(url), String(url)).toBe(false);
      expect(link(url), String(url)).toBeNull();
    }
  });

  it('reads resource requests as plain relative paths', () => {
    const res = (path: unknown) => parseFromFrame({ v: 1, type: 'resource', doc: 1, req: 1, path });
    expect(res('img/logo.png')).not.toBeNull();
    expect(res('../shared/site.css')).not.toBeNull();
    for (const path of [
      '/etc/passwd',
      'C:/Windows/win.ini',
      '\\\\host\\share\\x.png',
      'a\\b.png',
      'a/./b.png',
      'a//b.png',
      'x.png?y',
      'x.png#z',
      'a%2fb.png',
      'a\u0000.png',
      '',
    ]) {
      expect(isResourcePath(path), path).toBe(false);
      expect(res(path), path).toBeNull();
    }
  });
});

describe('the pages', () => {
  it('live on the one view origin', () => {
    expect(VIEW_ORIGIN).toBe('http://monolith-view.localhost');
    expect(Object.values(PAGE_URL)).toEqual([
      `${VIEW_ORIGIN}/pdf/`,
      `${VIEW_ORIGIN}/html/`,
      `${VIEW_ORIGIN}/model/`,
    ]);
  });
});
