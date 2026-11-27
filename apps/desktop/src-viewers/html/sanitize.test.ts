// The static HTML view's preparation (W4-01; ide I8): hostile pages lose every script and
// remote address before anything loads; the root's own resources come in as data: addresses.
// linkedom parses here; the live probe (scripts/frame-probe.mjs) checks the real WebView2.

import { DOMParser } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { BAR_ROOM, classify, decodeHtml, DOC_CSP, prepare, relativePath, type Resource } from './sanitize';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html') as unknown as Document;

function files(map: Record<string, [string, string]>) {
  const asked: string[] = [];
  const resolve = async (path: string): Promise<Resource | null> => {
    asked.push(path);
    const f = map[path];
    return f ? { mime: f[0], data: new TextEncoder().encode(f[1]).buffer as ArrayBuffer } : null;
  };
  return { asked, resolve };
}

const HOSTILE = `<!doctype html><html><head>
<meta http-equiv="refresh" content="0;url=https://evil.example/">
<meta http-equiv="Content-Security-Policy" content="default-src *">
<base href="https://evil.example/">
<link rel="preconnect" href="https://evil.example">
<link rel="dns-prefetch" href="//evil.example">
<link rel="stylesheet" href="https://evil.example/x.css">
<link rel="prefetch" href="next.html">
<script>parent.postMessage('pwned', '*')</script>
<script src="https://evil.example/x.js"></script>
<style>@import url(https://evil.example/i.css); body { background: url(https://evil.example/bg.png) }</style>
</head><body onload="fetch('http://127.0.0.1:9/hit')">
<img src="https://evil.example/pixel.gif" onerror="document.title='pwned'">
<img src="//evil.example/p2.gif">
<img srcset="https://evil.example/a.png 1x, https://evil.example/b.png 2x">
<a href="javascript:alert(1)">js</a>
<a href="https://example.com/page" target="_blank" ping="https://evil.example/ping">out</a>
<a href="#top">top</a>
<form action="https://evil.example/post"><input name="q"><button formaction="https://evil.example/f">go</button></form>
<iframe src="https://evil.example/"></iframe>
<object data="x.swf"></object><embed src="x.swf">
<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><text>s</text></a><image href="https://evil.example/s.png"/></svg>
<div style="background-image:url('https://evil.example/d.png')">d</div>
<video src="https://evil.example/v.mp4" poster="https://evil.example/p.png"></video>
<template><script>alert(1)</script></template>
<noscript><p>no script</p></noscript>
</body></html>`;

describe('preparing a static page', () => {
  it('removes every script, handler, frame, plugin and remote address', async () => {
    const { asked, resolve } = files({});
    const out = await prepare(parse(HOSTILE), resolve);
    const html = out.html.toLowerCase();
    for (const bad of [
      '<script',
      'onload',
      'onerror',
      'javascript:',
      'evil.example',
      '<iframe',
      '<object',
      '<embed',
      '<base',
      'refresh',
      'preconnect',
      'dns-prefetch',
      'prefetch',
      '@import',
      'ping=',
      'formaction',
      'action=',
      'target=',
      '127.0.0.1',
      '<template',
    ]) {
      expect(html, bad).not.toContain(bad);
    }
    // Links keep their text and show where they pointed; fragments stay links.
    expect(out.html).toContain('title="https://example.com/page"');
    expect(out.html).toContain('href="#top"');
    expect(out.html).toContain('<p>no script</p>');
    // Nothing was asked of the parent: every address here was remote.
    expect(asked).toEqual([]);
    expect(out.blocked).toBeGreaterThanOrEqual(10);
    expect(out.removed).toBeGreaterThanOrEqual(8);
    // The nested document's own policy comes first.
    expect(out.html).toContain(`content="${DOC_CSP}"`);
    expect(DOC_CSP).toContain("default-src 'none'");
    expect(DOC_CSP).not.toMatch(/script-src|connect-src|https?:/u);
  });

  it('inlines the root’s own images, style sheets and fonts as data: addresses', async () => {
    const { asked, resolve } = files({
      'img/logo.png': ['image/png', 'PNG'],
      'css/site.css': [
        'text/css',
        "@import 'more.css'; body{background:url(../img/bg.png)} @font-face{src:url(f.woff2)}",
      ],
      'img/bg.png': ['image/png', 'BG'],
      'css/f.woff2': ['font/woff2', 'W'],
    });
    const page = `<html><head><link rel="stylesheet" href="css/site.css"></head>
      <body><img src="img/logo.png" alt="logo"><img src="img/missing.png"><img src="/abs.png"></body></html>`;
    const out = await prepare(parse(page), resolve);
    expect(asked.sort()).toEqual([
      'css/f.woff2',
      'css/site.css',
      'img/bg.png',
      'img/logo.png',
      'img/missing.png',
    ]);
    expect(out.html).toContain(`src="data:image/png;base64,${btoa('PNG')}"`);
    expect(out.html).toContain(`url("data:image/png;base64,${btoa('BG')}")`);
    expect(out.html).toContain(`url("data:font/woff2;base64,${btoa('W')}")`);
    expect(out.html).not.toContain('<link');
    expect(out.html).not.toContain('@import');
    expect(out.html).not.toContain('missing.png');
    expect(out.loaded).toBe(4);
    // The missing image, the root-relative one and the @import.
    expect(out.blocked).toBe(3);
  });

  it('ends with room for the host’s bar, after the page’s own styles', async () => {
    const { resolve } = files({});
    const out = await prepare(
      parse('<html><head><style>p{}</style></head><body><p>x</p></body></html>'),
      resolve,
    );
    const room = `html::after { content: ''; display: block; height: ${BAR_ROOM}px; }`;
    expect(out.html).toContain(room);
    expect(out.html.indexOf(room)).toBeGreaterThan(out.html.indexOf('p{}'));
  });

  it('keeps data images and drops other data: addresses', async () => {
    const { resolve } = files({});
    const out = await prepare(
      parse('<img src="data:image/png;base64,AAAA"><img src="data:text/html,<script>1</script>">'),
      resolve,
    );
    expect(out.html).toContain('data:image/png;base64,AAAA');
    expect(out.html).not.toContain('data:text/html');
  });

  it('classifies addresses and makes paths relative to the document', () => {
    expect(classify('https://x.example/a.png')).toEqual({ kind: 'drop', blocked: true });
    expect(classify('//x.example/a.png')).toEqual({ kind: 'drop', blocked: true });
    expect(classify('/root.png')).toEqual({ kind: 'drop', blocked: true });
    expect(classify('file:///C:/x.png')).toEqual({ kind: 'drop', blocked: false });
    expect(classify('JavaScript:alert(1)')).toEqual({ kind: 'drop', blocked: false });
    expect(classify('#frag')).toEqual({ kind: 'keep' });
    expect(classify('img/a%20b.png?x#y')).toEqual({ kind: 'fetch', path: 'img/a b.png' });
    expect(relativePath(['css'], '../img/a.png')).toBe('img/a.png');
    expect(relativePath([], '../up.png')).toBe('../up.png');
    expect(relativePath([], 'a\\b.png')).toBe('a/b.png');
    expect(relativePath([], 'C:/x.png')).toBeNull();
    expect(relativePath([], '%ZZ')).toBeNull();
    expect(relativePath([], '..')).toBeNull();
  });

  it('decodes by BOM, meta charset, then UTF-8 or windows-1252', () => {
    const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
    expect(decodeHtml(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]).buffer)).toBe('A');
    expect(decodeHtml(enc('<p>ф</p>'))).toBe('<p>ф</p>');
    expect(decodeHtml(new Uint8Array([0x3c, 0x70, 0x3e, 0xe9]).buffer)).toBe('<p>é');
    const cp1251 = new Uint8Array([...new TextEncoder().encode('<meta charset="windows-1251"><p>'), 0xf4]);
    expect(decodeHtml(cp1251.buffer)).toContain('ф');
  });
});
