// Files the composer attaches (W3-06b; cli-features D2): images as image blocks (W2-07a),
// and now PDFs and UTF-8 text files (JSON, Markdown, code, logs) as document blocks, which
// the runtime already builds (`structured::message_parts`). The chip says exactly what goes
// out: the name, the size and how it is sent. Nothing is sent before the user's Send (C4).

import {
  IMAGE_TYPES,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  readAttachment,
  type DraftAttachment,
} from './composer';

export type DraftKind = 'image' | 'pdf' | 'text';

/** Per PDF or text file (the runtime's own cap). */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** All attachments of one message together (the runtime's own cap). */
export const MAX_DRAFT_BYTES = 30 * 1024 * 1024;

/** Text files by name, for the many the system gives no type ("" for `.rs`, `.ts`, …). */
const TEXT_EXT = new Set(
  (
    'txt md markdown mdx json jsonc jsonl ndjson csv tsv log xml yaml yml toml ini cfg conf env ' +
    'rs ts tsx js jsx mjs cjs svelte vue py go java kt c h cc cpp hpp cs swift rb php sh bash zsh ps1 psm1 bat cmd ' +
    'sql css scss less html htm graphql proto diff patch gradle cmake'
  ).split(' '),
);

/** What a file is sent as, and the media type it goes with; null when it cannot be attached. */
export function draftKind(file: {
  name: string;
  type: string;
}): { kind: DraftKind; mediaType: string } | null {
  const type = file.type.trim().toLowerCase();
  if (IMAGE_TYPES.includes(type)) return { kind: 'image', mediaType: type };
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (type === 'application/pdf' || (!type && ext === 'pdf'))
    return { kind: 'pdf', mediaType: 'application/pdf' };
  if (type === 'application/json') return { kind: 'text', mediaType: 'application/json' };
  if (type.startsWith('text/')) return { kind: 'text', mediaType: type.split(';')[0] ?? 'text/plain' };
  // The system's type is missing or generic for most code files: the name decides.
  if (
    (!type || type === 'application/octet-stream' || type === 'application/x-javascript') &&
    TEXT_EXT.has(ext)
  )
    return { kind: 'text', mediaType: ext === 'json' ? 'application/json' : 'text/plain' };
  return null;
}

export type DraftProblem = 'type' | 'size' | 'count' | 'total' | null;

/** Why `file` cannot join a draft that holds `count` files of `bytes` together, or null. */
export function draftProblem(
  file: { name: string; type: string; size: number },
  count: number,
  bytes: number,
): DraftProblem {
  const kind = draftKind(file);
  if (!kind) return 'type';
  if (file.size > (kind.kind === 'image' ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES)) return 'size';
  if (count >= MAX_ATTACHMENTS) return 'count';
  if (bytes + file.size > MAX_DRAFT_BYTES) return 'total';
  return null;
}

/** The kind of an attachment in a draft (from its media type). */
export function kindOf(a: Pick<DraftAttachment, 'mediaType'>): DraftKind {
  if (IMAGE_TYPES.includes(a.mediaType)) return 'image';
  return a.mediaType === 'application/pdf' ? 'pdf' : 'text';
}

export class NotText extends Error {}

/**
 * Reads a file the user picked, pasted or dropped. Images keep their preview; a text file
 * must be UTF-8 (the runtime sends its text, `NotText` otherwise).
 */
export async function readDraft(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'>,
): Promise<DraftAttachment> {
  const kind = draftKind(file);
  if (!kind) throw new NotText(file.name);
  if (kind.kind === 'image') return readAttachment(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (kind.kind === 'text') {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new NotText(file.name);
    }
  }
  const draft = await readAttachment({
    name: file.name || (kind.kind === 'pdf' ? 'document.pdf' : 'text.txt'),
    type: kind.mediaType,
    size: file.size,
    arrayBuffer: async () => bytes.buffer as ArrayBuffer,
  });
  // No picture of a document: the chip says what it is.
  return { ...draft, url: '' };
}
