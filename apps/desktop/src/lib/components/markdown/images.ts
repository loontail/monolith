// Images in Markdown: who may load one. A chat view and the Markdown
// viewer provide a resolver; it answers a `monolith-fs` address only for a local image file
// inside the chat's or the file's roots. Without a resolver (cards, Settings), and for any
// remote, data or other address, the image stays its alt text and address as text: nothing
// remote ever loads.

import { getContext, setContext } from 'svelte';
import { extensionOf } from '$lib/workspace/preview';

export interface MarkdownImage {
  /** Where it loads from. */
  src: string;
  /** Shows it large (a chat's media viewer), where a click does. */
  show?: () => void;
}

export interface MarkdownImages {
  /** The image `href` names, or null (it stays text). */
  resolve(href: string): Promise<MarkdownImage | null>;
  /** What `resolve` answered for `href` already, without asking; undefined: not known yet. */
  peek?(href: string): MarkdownImage | null | undefined;
}

const KEY = Symbol('markdown-images');

export function setMarkdownImages(images: MarkdownImages): void {
  setContext(KEY, images);
}

export function markdownImages(): MarkdownImages | undefined {
  return getContext<MarkdownImages | undefined>(KEY);
}

const IMAGE_EXT = new Set(['png', 'apng', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);

/**
 * Whether `href` may be asked for at all: a path (no scheme other than a drive letter, no
 * share, no query) naming an image file. Everything else stays text without a lookup.
 */
export function localImage(href: string): boolean {
  const raw = href.trim();
  if (!raw || raw.length > 1000) return false;
  if (/^[\\/]{2}/u.test(raw)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]+:/u.test(raw)) return false;
  if (/[?#]/u.test(raw)) return false;
  return IMAGE_EXT.has(extensionOf(raw));
}
