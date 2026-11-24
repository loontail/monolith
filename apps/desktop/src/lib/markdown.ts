// Markdown for chat messages and plan cards, rendered without any HTML string (brief 9.2). marked's lexer
// turns the text into tokens; this file maps them to a small node tree that Svelte renders
// as elements and text. Raw HTML stays visible text, images become their alt text and
// address as text (nothing remote loads), and only http(s) links are links, which open
// through the confirm dialog.

import { lexer, type Token, type Tokens } from 'marked';
import { token } from '$lib/cards/visibleText';
import { namedReference } from './entities';

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong' | 'em' | 'del'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] }
  | { t: 'br' };

export interface ListItem {
  /** null: not a task item. */
  checked: boolean | null;
  blocks: Block[];
}

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3 | 4; children: Inline[] }
  | { t: 'p'; children: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  /** `partial`: a fence still streaming (not closed yet); it is not highlighted. */
  | { t: 'code'; lang: string | null; text: string; partial?: boolean }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'hr' }
  | { t: 'table'; header: Inline[][]; rows: Inline[][][] }
  /** Raw HTML and anything unknown: shown as plain text. */
  | { t: 'raw'; text: string };

/** Plans are shown in full, but a runaway text is cut here. */
export const MAX_MARKDOWN = 200_000;

/**
 * Characters a reference must not bring into the text: C0 controls but tab and line breaks,
 * DEL, C1 and the bidirectional controls (a "Trojan source" reorder). They show as tokens
 * (⟨U+202E⟩), never as the character.
 */
const CONTROLS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

function shownControls(text: string): string {
  return text.replace(CONTROLS, (ch) => token(ch.codePointAt(0) ?? 0));
}

/** A numeric reference's character: U+FFFD for 0, surrogates and code points past U+10FFFF. */
function numeric(cp: number): string {
  if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(cp);
}

/**
 * Resolves the character references marked leaves in text tokens (CU-18), as CommonMark
 * reads them: every HTML5 named reference with its ";" (`&copy;`, `&nbsp;`), decimal ones of
 * 1-7 digits and hex ones of 1-6. Anything else stays as written (`&bogus;`, `&copy`). A
 * control or bidirectional character, from a reference or one marked already resolved, shows
 * as a token. Code spans and code blocks are never decoded: they show their source.
 */
export function decodeEntities(text: string): string {
  const decoded = text.includes('&')
    ? text.replace(
        /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/gu,
        (ref, dec, hex, name) => {
          if (dec !== undefined) return numeric(Number.parseInt(dec as string, 10));
          if (hex !== undefined) return numeric(Number.parseInt(hex as string, 16));
          return namedReference(name as string) ?? ref;
        },
      )
    : text;
  return shownControls(decoded);
}

export function safeHref(href: string): string | null {
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function inline(tokens: readonly Token[] | undefined): Inline[] {
  const out: Inline[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) out.push(...inline(t.tokens));
        else out.push({ t: 'text', text: decodeEntities(t.text) });
        break;
      }
      case 'escape':
        out.push({ t: 'text', text: (token as Tokens.Escape).text });
        break;
      case 'codespan':
        // CommonMark: no references in code spans; the source as it is (CU-18).
        out.push({ t: 'code', text: shownControls((token as Tokens.Codespan).text) });
        break;
      case 'strong':
      case 'em':
      case 'del':
        out.push({ t: token.type, children: inline((token as Tokens.Strong).tokens) });
        break;
      case 'br':
        out.push({ t: 'br' });
        break;
      case 'link': {
        const link = token as Tokens.Link;
        const href = safeHref(link.href);
        const children = inline(link.tokens);
        if (href) out.push({ t: 'link', href, children });
        else out.push(...children);
        break;
      }
      case 'image': {
        const image = token as Tokens.Image;
        out.push({ t: 'text', text: image.text ? `[${image.text}] (${image.href})` : `(${image.href})` });
        break;
      }
      case 'checkbox':
        break;
      default:
        // html tags and anything unknown: their source, as text.
        out.push({ t: 'text', text: token.raw });
    }
  }
  return out;
}

/** Maps block tokens of marked's lexer to the node tree. */
export function blocksOf(tokens: readonly Token[]): Block[] {
  return blocks(tokens);
}

function blocks(tokens: readonly Token[]): Block[] {
  const out: Block[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        // Task checkboxes are carried by the list item (`checked`).
        break;
      case 'heading': {
        const h = token as Tokens.Heading;
        out.push({
          t: 'heading',
          level: Math.min(4, Math.max(1, h.depth)) as 1 | 2 | 3 | 4,
          children: inline(h.tokens),
        });
        break;
      }
      case 'paragraph':
        out.push({ t: 'p', children: inline((token as Tokens.Paragraph).tokens) });
        break;
      case 'text': {
        const t = token as Tokens.Text;
        out.push({
          t: 'p',
          children: t.tokens ? inline(t.tokens) : [{ t: 'text', text: decodeEntities(t.text) }],
        });
        break;
      }
      case 'list': {
        const list = token as Tokens.List;
        out.push({
          t: 'list',
          ordered: list.ordered,
          start: typeof list.start === 'number' ? list.start : 1,
          items: list.items.map((item) => ({
            checked: item.task ? item.checked === true : null,
            blocks: blocks(item.tokens),
          })),
        });
        break;
      }
      case 'code': {
        const code = token as Tokens.Code;
        out.push({ t: 'code', lang: code.lang?.split(/\s/u)[0] || null, text: code.text });
        break;
      }
      case 'blockquote':
        out.push({ t: 'quote', blocks: blocks((token as Tokens.Blockquote).tokens) });
        break;
      case 'hr':
        out.push({ t: 'hr' });
        break;
      case 'table': {
        const table = token as Tokens.Table;
        out.push({
          t: 'table',
          header: table.header.map((cell) => inline(cell.tokens)),
          rows: table.rows.map((row) => row.map((cell) => inline(cell.tokens))),
        });
        break;
      }
      default:
        out.push({ t: 'raw', text: token.raw.replace(/\n+$/u, '') });
    }
  }
  return out;
}

export function parseMarkdown(text: string): Block[] {
  const source = text.length > MAX_MARKDOWN ? `${text.slice(0, MAX_MARKDOWN)}\n\n…` : text;
  return blocks(lexer(source, { gfm: true, breaks: false }));
}
