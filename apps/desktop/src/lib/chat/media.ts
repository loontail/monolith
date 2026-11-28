// The media of a chat in the order they came, as its media viewer goes through them: the images a
// message carried, those a tool result carried (a document's pages among them), and the Markdown
// images that may load (a local image file; the view finds it in the chat's roots) of every text the
// chat shows: answers (withdrawn ones too), thoughts, and what subagents reported. A picture shown
// twice counts once, where it came first. Subagents' and forked skills' rows count where they stand.

import { localImage } from '$lib/components/markdown/images';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { parseMarkdown, type Block, type Inline } from '$lib/markdown';
import { readFacts } from './cards';
import type { ImageRef } from './events';
import type { ChatItem, ToolItem, UserItem } from './timeline.svelte';
import { editPath } from './turnFiles';

export type T = (key: MessageKey, params?: Params) => string;

export type MediaOrigin =
  /** Stored by the runtime, by its hash. */
  | { kind: 'stored'; image: ImageRef }
  /**
   * A new message's own preview; `stored`: the image the runtime stored of it, once it took the
   * message (its original can be saved).
   */
  | { kind: 'local'; url: string; stored: () => ImageRef | null }
  /** A Markdown image as written. */
  | { kind: 'markdown'; href: string };

export interface ChatMedia {
  key: string;
  origin: MediaOrigin;
  label: string;
  /** The file it is or shows a page of, as the chat wrote it (a Read's path); null: none. */
  file: string | null;
  /** The name Save as suggests: a sent image's own; absent: the runtime's. */
  name?: string;
}

export const storedKey = (hash: string): string => `img:${hash}`;
export const localKey = (url: string): string => `url:${url}`;
export const markdownKey = (href: string): string => `md:${href.trim()}`;

/** The address a Markdown image's key holds; null for the key of another picture. */
export const markdownHref = (key: string): string | null => (key.startsWith('md:') ? key.slice(3) : null);

/**
 * The key of a message's attachment in the media, or null when it shows none: a new message's own
 * preview while it has one (also once the runtime stored the image), else the stored image.
 */
export function attachmentKey(a: { image?: ImageRef | null; url?: string | null }): string | null {
  if (a.url) return localKey(a.url);
  return a.image ? storedKey(a.image.hash) : null;
}

/** What the images of a tool result are called: "Image 2 from the tool result", "Page 4". */
export function toolImageLabel(t: T, i: number, page: number | null): string {
  return page === null
    ? t('attachment.toolImage', { index: i + 1 })
    : t('work.pdf.pageImage', { page: page + i });
}

/** The first page a document's images begin with; null where they are no pages. */
export function firstPageOf(tool: Pick<ToolItem, 'toolKind' | 'result'>): number | null {
  if (tool.toolKind !== 'read') return null;
  const facts = readFacts(tool.result?.structured ?? null);
  return facts && (facts.type === 'pdf' || facts.type === 'parts') ? (facts.firstPage ?? 1) : null;
}

interface Written {
  href: string;
  alt: string;
}

function* inlineImages(nodes: readonly Inline[]): Generator<Written> {
  for (const node of nodes) {
    if (node.t === 'image') yield { href: node.href, alt: node.alt };
    else if (node.t === 'strong' || node.t === 'em' || node.t === 'del' || node.t === 'link')
      yield* inlineImages(node.children);
  }
}

function* blockImages(blocks: readonly Block[]): Generator<Written> {
  for (const block of blocks) {
    if (block.t === 'heading' || block.t === 'p') yield* inlineImages(block.children);
    else if (block.t === 'quote') yield* blockImages(block.blocks);
    else if (block.t === 'list') for (const item of block.items) yield* blockImages(item.blocks);
    else if (block.t === 'table')
      for (const row of [block.header, ...block.rows]) for (const cell of row) yield* inlineImages(cell);
  }
}

type Parsed = WeakMap<object, { text: string; images: readonly Written[] }>;
/** The images of each text that has no blocks of its own, parsed again only when it changed. */
const thoughts: Parsed = new WeakMap();
const results: Parsed = new WeakMap();
const summaries: Parsed = new WeakMap();

function imagesOf(cache: Parsed, owner: object, text: string): readonly Written[] {
  const known = cache.get(owner);
  if (known?.text === text) return known.images;
  // No image without its `](`: most texts are never parsed.
  const images = text.includes('](') ? [...blockImages(parseMarkdown(text))] : [];
  cache.set(owner, { text, images });
  return images;
}

const nameOf = (path: string): string => path.split(/[\\/]/u).filter(Boolean).at(-1) ?? path;

/** A Markdown image as the media hold it; null for one that never loads (remote, no image file). */
export function markdownMedia(href: string, alt = ''): ChatMedia | null {
  if (!localImage(href)) return null;
  const at = href.trim();
  return { key: markdownKey(at), origin: { kind: 'markdown', href: at }, label: alt || nameOf(at), file: at };
}

/** Every picture of `items` (and of the messages still queued after them), the first time it shows. */
export function chatMedia(items: readonly ChatItem[], t: T, queued: readonly UserItem[] = []): ChatMedia[] {
  const out: ChatMedia[] = [];
  const seen = new Set<string>();
  const add = (media: ChatMedia | null) => {
    if (!media || seen.has(media.key)) return;
    seen.add(media.key);
    out.push(media);
  };
  const markdown = (images: Iterable<Written>) => {
    for (const image of images) add(markdownMedia(image.href, image.alt));
  };

  const user = (item: UserItem) => {
    for (const a of item.attachments) {
      if (a.kind !== 'image') continue;
      const label = t('user.attachment', { name: a.name });
      const name = a.name;
      if (a.url) {
        const stored = () => a.image ?? null;
        add({ key: localKey(a.url), origin: { kind: 'local', url: a.url, stored }, label, file: null, name });
      } else if (a.image)
        add({
          key: storedKey(a.image.hash),
          origin: { kind: 'stored', image: a.image },
          label,
          file: null,
          name,
        });
    }
  };

  const walk = (list: readonly ChatItem[]) => {
    for (const item of list) {
      if (item.kind === 'user') user(item);
      else if (item.kind === 'text') markdown(blockImages(item.blocks));
      else if (item.kind === 'thinking') {
        if (item.readable) markdown(imagesOf(thoughts, item, item.text));
      } else if (item.kind === 'tool') {
        const images = item.denial ? [] : (item.result?.images ?? []);
        const page = firstPageOf(item);
        const file = item.toolKind === 'read' ? editPath(item) : null;
        images.forEach((image, i) =>
          add({
            key: storedKey(image.hash),
            origin: { kind: 'stored', image },
            label: toolImageLabel(t, i, page),
            file,
          }),
        );
        walk(item.children);
      } else if (item.kind === 'subagent') {
        walk(item.children);
        // What it reported, under its steps: its call's result, and its task's own answer.
        markdown(imagesOf(results, item, item.result?.text ?? ''));
        if (item.report) markdown(imagesOf(summaries, item, item.summary ?? ''));
      }
    }
  };

  walk(items);
  for (const item of queued) user(item);
  return out;
}
