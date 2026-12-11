// Markdown for chat messages and plan cards, rendered without any HTML string. marked's lexer
// turns the text into tokens; this file maps them to a small node tree that Svelte renders
// as elements and text. Raw HTML stays visible text, images become their alt text and
// address as text (nothing remote loads), and only http(s) links are links, which open
// through the confirm dialog.
//
// An image is an `image` node; the view shows it only when a local path resolves
// inside the chat's or the file's roots (components/markdown/images.ts), else its alt text
// and address as text, as before. `$…$`, `$$…$$`, `\(…\)` and `\[…\]` are `math` nodes,
// drawn by KaTeX in a lazy chunk ($lib/katex), or shown as their source when it refuses.

import { Marked, type Token, type TokenizerExtension, type Tokens } from 'marked';
import { token } from '@monolith/design-system/visibleText';
import { namedReference } from './entities';

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong' | 'em' | 'del'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] }
  /** `href` as written; the view decides whether it loads (a local file in the roots only). */
  | { t: 'image'; href: string; alt: string }
  /** TeX, inline, or `display` for a `$$…$$` inside a paragraph. */
  | { t: 'math'; tex: string; display: boolean }
  | { t: 'br' };

export interface ListItem {
  /** null: not a task item. */
  checked: boolean | null;
  blocks: Block[];
}

export type ColumnAlign = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3 | 4; children: Inline[] }
  | { t: 'p'; children: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  /** `partial`: a fence still streaming (not closed yet); it is not highlighted. */
  | { t: 'code'; lang: string | null; text: string; partial?: boolean }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'hr' }
  /** `align`: each column's, as its delimiter row says (`:--`, `:-:`, `--:`); null: the default. */
  | { t: 'table'; header: Inline[][]; rows: Inline[][][]; align?: ColumnAlign[] }
  /** A display formula on lines of its own (`$$…$$`, `\[…\]`). */
  | { t: 'math'; tex: string }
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
 * Resolves the character references marked leaves in text tokens, as CommonMark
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
        // CommonMark: no references in code spans; the source as it is.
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
        out.push({ t: 'image', href: image.href, alt: shownControls(image.text ?? '') });
        break;
      }
      case 'math': {
        const math = token as MathToken;
        out.push({ t: 'math', tex: math.text, display: math.display });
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
      case 'mathBlock':
        out.push({ t: 'math', tex: (token as MathToken).text });
        break;
      case 'table': {
        const table = token as Tokens.Table;
        out.push({
          t: 'table',
          header: table.header.map((cell) => inline(cell.tokens)),
          rows: table.rows.map((row) => row.map((cell) => inline(cell.tokens))),
          align: table.align,
        });
        break;
      }
      default:
        out.push({ t: 'raw', text: token.raw.replace(/\n+$/u, '') });
    }
  }
  return out;
}

/** The longest formula drawn; a longer one stays text. */
export const MAX_TEX = 4000;

interface MathToken extends Tokens.Generic {
  type: 'math' | 'mathBlock';
  text: string;
  display: boolean;
}

const BLOCK_MATH = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/u;
const INLINE_MATH: readonly { re: RegExp; display: boolean }[] = [
  // $$…$$ inside a line: display.
  { re: /^\$\$(?!\s)([^$]+?)\$\$/u, display: true },
  // $…$: no space just inside, no digit right after, so "$5 and $10" stays text.
  { re: /^\$(?=[^\s$])((?:\\\$|[^$\n])+?)(?<=[^\s\\])\$(?!\d)/u, display: false },
  { re: /^\\\(([\s\S]+?)\\\)/u, display: false },
];

const mathBlock: TokenizerExtension = {
  name: 'mathBlock',
  level: 'block',
  start: (src) => src.match(/(?:^|\n) {0,3}(?:\$\$|\\\[)/u)?.index,
  tokenizer(src) {
    const m = BLOCK_MATH.exec(src);
    const tex = (m?.[1] ?? m?.[2])?.trim();
    if (!m || !tex || tex.length > MAX_TEX) return undefined;
    return { type: 'mathBlock', raw: m[0], text: tex, display: true } as MathToken;
  },
};

const mathInline: TokenizerExtension = {
  name: 'math',
  level: 'inline',
  start: (src) => src.match(/\$|\\\(/u)?.index,
  tokenizer(src) {
    for (const { re, display } of INLINE_MATH) {
      const m = re.exec(src);
      const tex = m?.[1]?.trim();
      if (m && tex && tex.length <= MAX_TEX)
        return { type: 'math', raw: m[0], text: tex, display } as MathToken;
    }
    return undefined;
  },
};

const md = new Marked({ gfm: true, breaks: false, extensions: [mathBlock, mathInline] });

/** marked's lexer with the math extension (the chat's streaming parser uses it too). */
export function lex(text: string): Token[] {
  return md.lexer(text);
}

export function parseMarkdown(text: string): Block[] {
  const source = text.length > MAX_MARKDOWN ? `${text.slice(0, MAX_MARKDOWN)}\n\n…` : text;
  return blocks(lex(source));
}
