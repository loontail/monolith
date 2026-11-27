// Prepares a static HTML document for the view (W4-01; ADR 0022; ide I8). The document shows
// in a nested frame sandboxed without scripts (`sandbox=""`), under this page's CSP
// (no connections, images, fonts and media only as data: and blob:), so nothing it holds can
// run or reach the network. This pass is the second line, and it makes the page look right:
//
// - scripts, event handlers, frames, plugins, `<base>`, refreshes and every other
//   `http-equiv` go, so no attempt is made at all (and the counts say what went);
// - remote and root-relative addresses are dropped before any request (`blocked`), links
//   keep their text and show their target as a tooltip;
// - relative images, style sheets, fonts and media of the same root become data: addresses:
//   the frame names them, the parent reads them through the guard (`resolve`);
// - style sheets are inlined, `@import` dropped, `url()` inside them resolved the same way.
//
// Pure DOM work on a parsed document (DOMParser makes an inert one: nothing loads or runs
// while it is prepared). The tests run it on linkedom.

import { RESOURCE_COUNT_MAX } from '../../src/lib/viewers/protocol';

export interface Resource {
  mime: string;
  data: ArrayBuffer;
}

export type Resolve = (path: string) => Promise<Resource | null>;

export interface Prepared {
  html: string;
  /** Relative resources inlined. */
  loaded: number;
  /** Remote, root-relative or unreadable addresses not loaded. */
  blocked: number;
  /** Scripts, handlers and active elements removed. */
  removed: number;
}

/** Elements that never show here. */
const DROP = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'portal',
  'fencedframe',
  'base',
  'template',
  'track',
  'param',
];

/** Px after a document's end, where the host's bar floats. */
export const BAR_ROOM = 72;

/** The policy the nested document gets in addition to the page's (it can only narrow it). */
export const DOC_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; media-src data:; form-action 'none'";

/** Attributes that hold an address something loads. */
const LOADS: ReadonlyArray<[string, string]> = [
  ['img', 'src'],
  ['input', 'src'],
  ['source', 'src'],
  ['video', 'src'],
  ['video', 'poster'],
  ['audio', 'src'],
  ['image', 'href'],
  ['image', 'xlink:href'],
  ['feimage', 'href'],
  ['feimage', 'xlink:href'],
];

const IMAGE_DATA = /^data:(image\/(png|apng|jpeg|gif|webp|avif|bmp|x-icon|svg\+xml)|font\/[a-z0-9.+-]+);/iu;

type Kind = { kind: 'keep' } | { kind: 'drop'; blocked: boolean } | { kind: 'fetch'; path: string };

/** A relative reference as a path below the document's folder (`a/b.png`, `../c.css`), or null. */
export function relativePath(baseSegments: readonly string[], ref: string): string | null {
  let r = ref.trim().replaceAll('\\', '/');
  r = r.split('#')[0].split('?')[0];
  if (r === '') return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(r);
  } catch {
    return null;
  }
  if (decoded.includes(':') || hasControl(decoded)) return null;
  const out = [...baseSegments];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else out.push('..');
    } else out.push(seg);
  }
  return out.length > 0 && out[out.length - 1] !== '..' ? out.join('/') : null;
}

/** Whether `s` holds a C0 control character. */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) < 0x20) return true;
  return false;
}

/** What to do with an address in a load attribute or a CSS `url()`. */
export function classify(raw: string, baseSegments: readonly string[] = []): Kind {
  const value = raw.trim();
  if (value === '') return { kind: 'keep' };
  if (value.startsWith('#')) return { kind: 'keep' };
  const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(value)?.[1]?.toLowerCase();
  if (scheme === 'data') return IMAGE_DATA.test(value) ? { kind: 'keep' } : { kind: 'drop', blocked: false };
  if (scheme === 'http' || scheme === 'https' || value.startsWith('//'))
    return { kind: 'drop', blocked: true };
  if (scheme) return { kind: 'drop', blocked: false };
  if (value.startsWith('/')) return { kind: 'drop', blocked: true };
  const path = relativePath(baseSegments, value);
  return path ? { kind: 'fetch', path } : { kind: 'drop', blocked: true };
}

function base64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function dataUrl(r: Resource): string {
  return `data:${r.mime};base64,${base64(r.data)}`;
}

/** Fetches each path once, up to the cap; the counts are shared by the whole document. */
export class Loader {
  readonly #resolve: Resolve;
  readonly #seen = new Map<string, Promise<Resource | null>>();
  loaded = 0;
  blocked = 0;

  constructor(resolve: Resolve) {
    this.#resolve = resolve;
  }

  get(path: string): Promise<Resource | null> {
    let p = this.#seen.get(path);
    if (!p) {
      p =
        this.#seen.size >= RESOURCE_COUNT_MAX ? Promise.resolve(null) : this.#resolve(path).catch(() => null);
      this.#seen.set(path, p);
    }
    return p;
  }

  /** The data: address for `path`, or null (counted as blocked). */
  async url(path: string): Promise<string | null> {
    const r = await this.get(path);
    if (!r) {
      this.blocked += 1;
      return null;
    }
    this.loaded += 1;
    return dataUrl(r);
  }
}

const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")]*?))\s*\)/giu;
const IMPORT_RE = /@import\s+[^;]*;?/giu;

/** A style sheet with `@import` dropped and every `url()` resolved against `baseSegments`. */
export async function rewriteCss(
  css: string,
  baseSegments: readonly string[],
  loader: Loader,
): Promise<string> {
  let text = css.replace(IMPORT_RE, () => {
    loader.blocked += 1;
    return '';
  });
  const found = [...text.matchAll(URL_RE)];
  const replaced = await Promise.all(
    found.map(async (m) => {
      const ref = m[1] ?? m[2] ?? m[3] ?? '';
      const k = classify(ref, baseSegments);
      if (k.kind === 'keep') return m[0];
      if (k.kind === 'drop') {
        if (k.blocked) loader.blocked += 1;
        return 'url("")';
      }
      const url = await loader.url(k.path);
      return url ? `url("${url}")` : 'url("")';
    }),
  );
  let i = 0;
  text = text.replace(URL_RE, () => replaced[i++] ?? 'url("")');
  return text;
}

function decodeText(data: ArrayBuffer): string {
  return new TextDecoder('utf-8').decode(data);
}

function segmentsOf(path: string): string[] {
  const parts = path.split('/');
  parts.pop();
  return parts;
}

/** Removes every attribute that runs script or submits, counting them. */
function stripActiveAttributes(el: Element): number {
  let n = 0;
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase();
    if (
      name.startsWith('on') ||
      name === 'srcdoc' ||
      name === 'formaction' ||
      name === 'action' ||
      name === 'ping'
    ) {
      el.removeAttribute(attr.name);
      n += 1;
    } else if (/^\s*(javascript|vbscript):/iu.test(attr.value)) {
      el.removeAttribute(attr.name);
      n += 1;
    }
  }
  return n;
}

/** Prepares `doc` (mutated) and serializes it. */
export async function prepare(doc: Document, resolve: Resolve): Promise<Prepared> {
  const loader = new Loader(resolve);
  let removed = 0;

  for (const el of [...doc.querySelectorAll(DROP.join(','))]) {
    el.remove();
    removed += 1;
  }
  // svg:script and other namespaced scripts that a selector may miss.
  for (const el of [...doc.querySelectorAll('*')]) {
    if (el.localName.toLowerCase() === 'script') {
      el.remove();
      removed += 1;
    }
  }
  for (const meta of [...doc.querySelectorAll('meta')]) {
    const equiv = meta.getAttribute('http-equiv');
    if (equiv === null) continue;
    meta.remove();
    if (equiv.trim().toLowerCase() !== 'content-type') removed += 1;
  }

  const jobs: Promise<void>[] = [];

  for (const el of [...doc.querySelectorAll('*')]) {
    removed += stripActiveAttributes(el);
    const tag = el.localName.toLowerCase();

    // Links keep their text; where they pointed shows as a tooltip.
    if (tag === 'a' || tag === 'area') {
      for (const name of ['href', 'xlink:href']) {
        const href = el.getAttribute(name);
        if (href === null || href.trim().startsWith('#')) continue;
        el.removeAttribute(name);
        el.removeAttribute('target');
        if (!el.hasAttribute('title') && href.trim()) el.setAttribute('title', href.trim().slice(0, 300));
      }
    }
    for (const name of ['href', 'xlink:href']) {
      if (tag === 'a' || tag === 'area' || tag === 'image' || tag === 'feimage' || tag === 'link') continue;
      const v = el.getAttribute(name);
      // `<use href>` and the like: only fragments of this document.
      if (v !== null && !v.trim().startsWith('#')) el.removeAttribute(name);
    }

    // srcset: the plain src wins; without one, the first candidate becomes it.
    if (el.hasAttribute('srcset')) {
      const srcset = el.getAttribute('srcset') ?? '';
      el.removeAttribute('srcset');
      el.removeAttribute('sizes');
      if (!el.hasAttribute('src') && (tag === 'img' || tag === 'source')) {
        const first = srcset.split(',')[0]?.trim().split(/\s+/u)[0];
        if (first) el.setAttribute('src', first);
      }
    }

    for (const [t, attr] of LOADS) {
      if (tag !== t || !el.hasAttribute(attr)) continue;
      const k = classify(el.getAttribute(attr) ?? '');
      if (k.kind === 'keep') continue;
      if (k.kind === 'drop') {
        el.removeAttribute(attr);
        if (k.blocked) loader.blocked += 1;
        continue;
      }
      el.removeAttribute(attr);
      jobs.push(
        loader.url(k.path).then((url) => {
          if (url) el.setAttribute(attr, url);
        }),
      );
    }
    // The old `background` attribute of body and tables.
    if (el.hasAttribute('background')) {
      const k = classify(el.getAttribute('background') ?? '');
      el.removeAttribute('background');
      if (k.kind === 'drop' && k.blocked) loader.blocked += 1;
      if (k.kind === 'fetch')
        jobs.push(
          loader.url(k.path).then((url) => {
            if (url) el.setAttribute('background', url);
          }),
        );
    }
    if (el.hasAttribute('style')) {
      const css = el.getAttribute('style') ?? '';
      if (/url\(|@import/iu.test(css))
        jobs.push(rewriteCss(css, [], loader).then((out) => el.setAttribute('style', out)));
    }
  }

  // Style elements and linked style sheets (inlined in place); other links go.
  for (const style of [...doc.querySelectorAll('style')]) {
    jobs.push(
      rewriteCss(style.textContent ?? '', [], loader).then((out) => {
        style.textContent = out;
      }),
    );
  }
  for (const link of [...doc.querySelectorAll('link')]) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/u);
    const href = link.getAttribute('href') ?? '';
    if (!rel.includes('stylesheet') || rel.includes('alternate')) {
      link.remove();
      continue;
    }
    const k = classify(href);
    if (k.kind !== 'fetch') {
      if (k.kind === 'drop' && k.blocked) loader.blocked += 1;
      link.remove();
      continue;
    }
    jobs.push(
      loader.get(k.path).then(async (r) => {
        if (!r || r.mime !== 'text/css') {
          loader.blocked += 1;
          link.remove();
          return;
        }
        loader.loaded += 1;
        const style = doc.createElement('style');
        const media = link.getAttribute('media');
        if (media) style.setAttribute('media', media);
        style.textContent = await rewriteCss(decodeText(r.data), segmentsOf(k.path), loader);
        link.replaceWith(style);
      }),
    );
  }
  await Promise.all(jobs);

  // The nested document's own policy, first in its head.
  const head = doc.head ?? doc.documentElement.insertBefore(doc.createElement('head'), doc.body);
  const meta = doc.createElement('meta');
  meta.setAttribute('http-equiv', 'Content-Security-Policy');
  meta.setAttribute('content', DOC_CSP);
  head.insertBefore(meta, head.firstChild);
  // Room after the end for the host's floating bar (files-editor.md 2.11), after the document's
  // own styles so it is not taken back.
  const room = doc.createElement('style');
  room.textContent = `html::after { content: ''; display: block; height: ${BAR_ROOM}px; }`;
  head.append(room);

  return {
    html: `<!doctype html>\n${doc.documentElement.outerHTML}`,
    loaded: loader.loaded,
    blocked: loader.blocked,
    removed,
  };
}

/** Text from the bytes: BOM, then a `<meta charset>` in the first 1024 bytes, then UTF-8 or windows-1252. */
export function decodeHtml(data: ArrayBuffer): string {
  const b = new Uint8Array(data);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  const head = new TextDecoder('windows-1252').decode(b.subarray(0, 1024));
  const label = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)/iu.exec(head)?.[1];
  if (label) {
    try {
      return new TextDecoder(label).decode(b);
    } catch {
      // An unknown label: fall through.
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}
