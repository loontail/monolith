// The media of a chat in the order they came, as its media viewer goes through them: the images a
// message carried, those a tool result carried (a document's pages among them), and the Markdown
// images of the answers that may load (a local image file; the view finds it in the chat's roots).
// A picture shown twice counts once, where it came first. Subagents' and forked skills' rows count
// where they stand.

import type { Inline, Block } from '$lib/markdown';
import { localImage } from '$lib/components/markdown/images';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { readFacts } from './cards';
import type { ImageRef } from './events';
import type { ChatItem, ToolItem, UserItem } from './timeline.svelte';
import { editPath } from './turnFiles';

export type T = (key: MessageKey, params?: Params) => string;

export type MediaOrigin =
  /** Stored by the runtime, by its hash. */
  | { kind: 'stored'; image: ImageRef }
  /** A new message's own preview, before the runtime stored it. */
  | { kind: 'local'; url: string }
  /** A Markdown image as written. */
  | { kind: 'markdown'; href: string };

export interface ChatMedia {
  key: string;
  origin: MediaOrigin;
  label: string;
  /** The file it is or shows a page of, as the chat wrote it (a Read's path); null: none. */
  file: string | null;
}

export const storedKey = (hash: string): string => `img:${hash}`;
export const localKey = (url: string): string => `url:${url}`;
export const markdownKey = (href: string): string => `md:${href.trim()}`;

/** The key of a message's attachment in the media, or null when it shows none. */
export function attachmentKey(a: { image?: ImageRef | null; url?: string | null }): string | null {
  if (a.image) return storedKey(a.image.hash);
  return a.url ? localKey(a.url) : null;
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

function* inlineImages(nodes: readonly Inline[]): Generator<{ href: string; alt: string }> {
  for (const node of nodes) {
    if (node.t === 'image') yield { href: node.href, alt: node.alt };
    else if (node.t === 'strong' || node.t === 'em' || node.t === 'del' || node.t === 'link')
      yield* inlineImages(node.children);
  }
}

function* blockImages(blocks: readonly Block[]): Generator<{ href: string; alt: string }> {
  for (const block of blocks) {
    if (block.t === 'heading' || block.t === 'p') yield* inlineImages(block.children);
    else if (block.t === 'quote') yield* blockImages(block.blocks);
    else if (block.t === 'list') for (const item of block.items) yield* blockImages(item.blocks);
    else if (block.t === 'table')
      for (const row of [block.header, ...block.rows]) for (const cell of row) yield* inlineImages(cell);
  }
}

const nameOf = (path: string): string => path.split(/[\\/]/u).filter(Boolean).at(-1) ?? path;

/** Every picture of `items` (and of the messages still queued after them), the first time it shows. */
export function chatMedia(items: readonly ChatItem[], t: T, queued: readonly UserItem[] = []): ChatMedia[] {
  const out: ChatMedia[] = [];
  const seen = new Set<string>();
  const add = (media: ChatMedia) => {
    if (seen.has(media.key)) return;
    seen.add(media.key);
    out.push(media);
  };

  const user = (item: UserItem) => {
    for (const a of item.attachments) {
      if (a.kind !== 'image') continue;
      const label = t('user.attachment', { name: a.name });
      if (a.image)
        add({ key: storedKey(a.image.hash), origin: { kind: 'stored', image: a.image }, label, file: null });
      else if (a.url) add({ key: localKey(a.url), origin: { kind: 'local', url: a.url }, label, file: null });
    }
  };

  const walk = (list: readonly ChatItem[]) => {
    for (const item of list) {
      if (item.kind === 'user') user(item);
      else if (item.kind === 'text') {
        if (item.retracted) continue;
        for (const image of blockImages(item.blocks)) {
          if (!localImage(image.href)) continue;
          const href = image.href.trim();
          add({
            key: markdownKey(href),
            origin: { kind: 'markdown', href },
            label: image.alt || nameOf(href),
            file: href,
          });
        }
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
      } else if (item.kind === 'subagent') walk(item.children);
    }
  };

  walk(items);
  for (const item of queued) user(item);
  return out;
}
