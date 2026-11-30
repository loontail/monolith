import { describe, expect, it } from 'vitest';
import { hasSource, LARGE_TEXT, mayNotPlay, viewerOf } from './preview';
import { encodePath, fileUrl, thumbUrl, useFileUrls } from './index';

describe('which view opens a file', () => {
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
    // PDF and static HTML: viewer frames (a second origin, no IPC).
    expect(viewerOf('a.PDF')).toBe('pdf');
    for (const name of ['page.html', 'b.HTM', 'c.xhtml']) expect(viewerOf(name), name).toBe('html');
    expect(viewerOf('blob', { kind: 'pdf', size: 10 })).toBe('pdf');
    expect(hasSource('html')).toBe(true);
    expect(hasSource('pdf')).toBe(false);
    for (const name of ['a.glb', 'b.GLTF', 'c.obj', 'd.stl', 'e.ply', 'f.fbx', 'g.3mf', 'h.vrm'])
      expect(viewerOf(name), name).toBe('model');
    for (const name of ['a.step', 'b.STP', 'c.iges', 'd.igs', 'e.brep', 'f.brp'])
      expect(viewerOf(name), name).toBe('cad');
    // The native files of CAD programs too; a FreeCAD file is a ZIP inside, not an archive to list.
    for (const name of ['g.FCStd', 'h.dwg', 'i.SLDPRT', 'j.f3d', 'k.3dm'])
      expect(viewerOf(name, { kind: 'archive', size: 10 }), name).toBe('cad');
    // A material file is text; the 3D formats not read yet say what they are.
    expect(viewerOf('scene.mtl', { kind: 'model3d', size: 10 })).toBeNull();
    expect(viewerOf('a.ifc', { kind: 'model3d', size: 10 })).toBe('external');
    expect(hasSource('model', 'a.obj') && hasSource('model', 'a.gltf') && hasSource('cad', 'a.step')).toBe(
      true,
    );
    expect(hasSource('model', 'a.glb') || hasSource('model', 'a.stl')).toBe(false);
    // Office files, archives and the like are parsed in Rust (previewData.test.ts); what
    // has no reader shows its facts and its bytes.
    for (const name of ['b.heic', 'd.rar', 'e.bz2']) expect(viewerOf(name), name).toBe('external');
    expect(viewerOf('c.7z')).toBe('archive');
    // Code and text: the file tab.
    expect(viewerOf('src/main.rs')).toBeNull();
    expect(viewerOf('notes.txt')).toBeNull();
  });

  it('uses the core kind and size when the name says nothing', () => {
    // Bytes of no known kind: no viewer reads them (they offer Explorer, and their bytes).
    expect(viewerOf('blob', { kind: 'binary', size: 10 })).toBe('external');
    expect(viewerOf('capture.dat', { kind: 'binary', size: 10 })).toBe('external');
    expect(viewerOf('cache.db', { kind: 'binary', size: 10 })).toBe('external');
    expect(viewerOf('cache.db', { kind: 'table', size: 10 })).toBe('data');
    expect(viewerOf('LICENSE', { kind: 'text', size: 10 })).toBeNull();
    expect(viewerOf('huge.txt', { kind: 'text', size: LARGE_TEXT + 1 })).toBe('lines');
    expect(viewerOf('dump', { kind: 'image', size: 10 })).toBe('external');
  });

  it('knows what is also text, and what may not play', () => {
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
