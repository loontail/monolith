// The scenes of scripts/ui (scripts/ui-snapshot.mjs runs them): how files are joined, the screens of
// the reference, the side by side page, and the build that is served for them.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileFor, serve } from './lib/ui-build.mjs';
import { fileName, writeCompare } from './ui/compare.mjs';
import { mock, ref } from './ui/lib.mjs';
import { SCREENS, THEMES } from './ui/reference.mjs';
import { joinScenes, loadScenes } from './ui/scenes.mjs';

const temp = mkdtempSync(join(tmpdir(), 'monolith-ui-scenes-'));
after(() => rmSync(temp, { recursive: true, force: true }));

describe('the screens of the reference', () => {
  it('are 67, each once, with flags that say what the window shows', () => {
    assert.equal(SCREENS.length, 67);
    assert.equal(new Set(SCREENS.map((s) => s.id)).size, 67);
    for (const screen of SCREENS) {
      assert.match(screen.id, /^[a-z][a-z0-9]*$/, screen.id);
      assert.ok(screen.name && screen.section, screen.id);
      assert.match(screen.flags, /^open:(working|decide|done|limit),tabs:git=atlas/, screen.id);
    }
  });

  it('have a scene in both themes, whoever draws them', async () => {
    const { scenes, open } = await loadScenes();
    for (const { id } of SCREENS)
      for (const theme of THEMES) {
        const scene = scenes.get(`${theme.prefix}:${id}`);
        assert.equal(scene?.ref, id);
        const flags = scene.mocks.split(',');
        assert.equal(flags[0], 'ref');
        assert.equal(flags.at(-1), `theme:${theme.id}`);
      }
    // The shell draws these; the frame around the others is in their flags.
    for (const id of ['work', 'plus', 'plusf', 'plusg', 'tabs', 'bare', 'inbox', 'new', 'files', 'term'])
      assert.ok(!open.includes(id), id);
  });
});

describe('scenes', () => {
  it('of several files are one list; a name two of them have is refused', () => {
    const a = { one: mock('demo'), two: async () => {} };
    const { scenes } = joinScenes([
      ['a.mjs', a],
      ['b.mjs', { three: mock('empty') }],
    ]);
    assert.deepEqual([...scenes.keys()].slice(0, 3), ['one', 'two', 'three']);
    assert.throws(
      () =>
        joinScenes([
          ['a.mjs', a],
          ['b.mjs', { two: mock('x') }],
        ]),
      /two is in a\.mjs and in b\.mjs/,
    );
  });

  it('of one screen are joined: flags, steps in order, and what each part measures', async () => {
    const steps = [];
    const part = (name, flags, sizes) =>
      ref('work', { flags, sizes, run: async () => void steps.push(name) });
    const { scenes, open } = joinScenes([
      ['agents.mjs', part('agents', 'agents-busy', { row: { h: 38 } })],
      ['shell.mjs', part('shell', '', { tab: { h: 30 } })],
    ]);
    const scene = scenes.get('ref:work');
    assert.equal(scene.mocks, 'ref,open:working,tabs:git=atlas+chat,panel:agents,agents-busy,theme:dark');
    assert.deepEqual(scene.sizes, { row: { h: 38 }, tab: { h: 30 } });
    await scene.run(null, {});
    assert.deepEqual(steps, ['agents', 'shell']);
    assert.ok(!open.includes('work'));
    assert.ok(open.includes('git'));
    assert.equal(scenes.get('ref:git').mocks, 'ref,open:working,tabs:git=atlas,column:changes,theme:dark');
    assert.deepEqual(scenes.get('ref:git').sizes, {});
  });

  it('of one screen may not disagree on a size, and a screen has to exist', () => {
    const part = (h) => ref('work', { sizes: { tab: { h } } });
    assert.throws(
      () =>
        joinScenes([
          ['a.mjs', part(30)],
          ['b.mjs', part(31)],
        ]),
      /ref:work has two sizes of tab/,
    );
    assert.doesNotThrow(() =>
      joinScenes([
        ['a.mjs', part(30)],
        ['b.mjs', part(30)],
      ]),
    );
    assert.throws(() => ref('nowhere'), /no screen of the reference/);
  });
});

describe('the reference beside the app', () => {
  const picture = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );

  it('is a page with every screen: the captured ones compared, the others named', () => {
    const against = join(temp, 'reference');
    const out = join(temp, 'out');
    mkdirSync(out);
    for (const theme of THEMES) {
      mkdirSync(join(against, 'screens', theme.id), { recursive: true });
      for (const { id } of SCREENS) writeFileSync(join(against, 'screens', theme.id, `${id}.png`), picture);
    }
    writeFileSync(join(out, 'ref-work-screenshot.png'), picture);
    writeFileSync(join(out, 'ref-light-work-screenshot.png'), picture);
    const { path, missing } = writeCompare(out, against, ['git']);
    assert.equal(missing.length, 2 * 66);
    assert.ok(!missing.includes('ref:work') && missing.includes('ref-light:git'));
    const html = readFileSync(path, 'utf8');
    assert.equal(html.match(/data-compare/g).length, 2);
    assert.match(html, /Agents at work, Fog: reference, app, difference/);
    assert.match(html, /Git tab: Graph and changes <code>git<\/code> <small>/);
  });

  it('needs the folder of the reference', () => {
    assert.throws(() => writeCompare(temp, join(temp, 'nowhere')), /no picture/);
  });

  it('names files without a colon', () => {
    assert.equal(fileName('ref-light:work'), 'ref-light-work');
  });
});

describe('the served build', () => {
  const folder = join(temp, 'app');
  mkdirSync(join(folder, '_app'), { recursive: true });
  writeFileSync(join(folder, 'index.html'), '<title>app</title>');
  writeFileSync(join(folder, '_app', 'a.js'), '1');
  writeFileSync(join(temp, 'outside.txt'), 'outside');
  const page = join(folder, 'index.html');

  it('answers with a file in it, and with the page for everything else', () => {
    assert.equal(fileFor(folder, '/_app/a.js?v=1'), join(folder, '_app', 'a.js'));
    for (const url of ['/', '/?devMocks=ref', '/_app', '/_app/gone.js', '//', 'http://['])
      assert.equal(fileFor(folder, url), page, url);
  });

  it('never leaves its folder', () => {
    for (const url of [
      '/../outside.txt',
      '/%2e%2e/outside.txt',
      '/..%5coutside.txt',
      '/_app/..%2f..%2foutside.txt',
      '/%',
    ])
      assert.equal(fileFor(folder, url), page, url);
  });

  it('is there on a loopback port of its own', async () => {
    const server = await serve(folder);
    try {
      assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
      const answer = await fetch(`${server.url}_app/a.js`);
      assert.equal(answer.headers.get('content-type'), 'text/javascript');
      assert.equal(await answer.text(), '1');
      assert.equal(await (await fetch(`${server.url}somewhere`)).text(), '<title>app</title>');
    } finally {
      server.close();
    }
  });
});
