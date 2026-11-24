import { describe, expect, it } from 'vitest';
import { hasSource, LARGE_TEXT, mayNotPlay, openAs, viewerOf } from './preview';
import { encodePath, fileUrl, thumbUrl, useFileUrls } from './index';

describe('which view opens a file (W3-06b)', () => {
  it('picks a viewer by name', () => {
    expect(viewerOf('a/shot.PNG')).toBe('image');
    expect(viewerOf('logo.svg')).toBe('svg');
    expect(viewerOf('clip.mp4')).toBe('video');
    expect(viewerOf('voice.wav')).toBe('audio');
    expect(viewerOf('README.md')).toBe('markdown');
    expect(viewerOf('tsconfig.jsonc')).toBe('json');
    expect(viewerOf('data.csv')).toBe('table');
    expect(viewerOf('build.log')).toBe('lines');
    expect(viewerOf('events.ndjson')).toBe('lines');
    expect(viewerOf('tool.exe')).toBe('hex');
    // PDF and static HTML: W4-01's viewer frames (a second origin, no IPC).
    expect(viewerOf('a.PDF')).toBe('pdf');
    for (const name of ['page.html', 'b.HTM', 'c.xhtml']) expect(viewerOf(name), name).toBe('html');
    expect(viewerOf('blob', { kind: 'pdf', size: 10 })).toBe('pdf');
    expect(hasSource('html')).toBe(true);
    expect(hasSource('pdf')).toBe(false);
    for (const name of ['a.glb', 'b.GLTF', 'c.obj', 'd.stl', 'e.ply', 'f.fbx', 'g.3mf', 'h.vrm'])
      expect(viewerOf(name), name).toBe('model');
    for (const name of ['a.step', 'b.STP', 'c.iges', 'd.igs', 'e.brep', 'f.brp'])
      expect(viewerOf(name), name).toBe('cad');
    // A material file is text; the 3D formats not read yet say what they are.
    expect(viewerOf('scene.mtl', { kind: 'model3d', size: 10 })).toBeNull();
    expect(viewerOf('a.ifc', { kind: 'model3d', size: 10 })).toBe('external');
    expect(hasSource('model', 'a.obj') && hasSource('model', 'a.gltf') && hasSource('cad', 'a.step')).toBe(
      true,
    );
    expect(hasSource('model', 'a.glb') || hasSource('model', 'a.stl')).toBe(false);
    // Office files, archives and the like are parsed in Rust (W5-05; previewData.test.ts); what
    // has no reader opens with its own app.
    for (const name of ['b.heic', 'c.7z', 'd.rar', 'e.bz2']) expect(viewerOf(name), name).toBe('external');
    // Code and text: the file tab.
    expect(viewerOf('src/main.rs')).toBeNull();
    expect(viewerOf('notes.txt')).toBeNull();
  });

  it('uses the core kind and size when the name says nothing', () => {
    expect(viewerOf('blob', { kind: 'binary', size: 10 })).toBe('hex');
    expect(viewerOf('LICENSE', { kind: 'text', size: 10 })).toBeNull();
    expect(viewerOf('huge.txt', { kind: 'text', size: LARGE_TEXT + 1 })).toBe('lines');
    expect(viewerOf('dump', { kind: 'image', size: 10 })).toBe('external');
  });

  it('opens the source when a link names a line', () => {
    expect(openAs('README.md', null, false)).toEqual({ kind: 'preview', viewer: 'markdown' });
    expect(openAs('README.md', null, true)).toEqual({ kind: 'file' });
    expect(openAs('data.json', null, true)).toEqual({ kind: 'file' });
    // An image has no lines; a log keeps its viewer and scrolls to the line.
    expect(openAs('shot.png', null, true)).toEqual({ kind: 'preview', viewer: 'image' });
    expect(openAs('app.log', null, true)).toEqual({ kind: 'preview', viewer: 'lines' });
    expect(openAs('main.rs', null, true)).toEqual({ kind: 'file' });
    expect(openAs('part.obj', null, true)).toEqual({ kind: 'file' });
    expect(openAs('part.stl', null, true)).toEqual({ kind: 'preview', viewer: 'model' });
    expect(hasSource('svg')).toBe(true);
    expect(hasSource('image')).toBe(false);
    expect(mayNotPlay('movie.mkv')).toBe(true);
    expect(mayNotPlay('movie.mp4')).toBe(false);
  });

  it('builds monolith-fs addresses only from a root the core handed out', () => {
    const root = {
      id: 'r1',
      fileBase: 'http://monolith-fs.localhost/r/tok/',
      thumbBase: 'http://monolith-fs.localhost/t/tok/',
    };
    expect(encodePath('docs/a b#?.png')).toBe('docs/a%20b%23%3F.png');
    expect(fileUrl(root, 'docs/a b.png')).toBe('http://monolith-fs.localhost/r/tok/docs/a%20b.png');
    expect(thumbUrl(root, 'x.png', 5000)).toBe('http://monolith-fs.localhost/t/tok/x.png?w=1024');
    // Anything that is not the protocol's own base gives no address at all.
    expect(fileUrl({ ...root, fileBase: 'https://example.com/' }, 'x.png')).toBeNull();
    expect(fileUrl({ ...root, fileBase: '' }, 'x.png')).toBeNull();
    useFileUrls((_, path) => `data:test,${path}`);
    expect(fileUrl(root, 'x.png')).toBe('data:test,x.png');
    useFileUrls(null);
    expect(fileUrl(root, 'x.png')).toBe('http://monolith-fs.localhost/r/tok/x.png');
  });
});
