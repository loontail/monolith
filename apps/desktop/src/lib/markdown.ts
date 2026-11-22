// Markdown for chat messages and plan cards, rendered without any HTML string (brief 9.2). marked's lexer
// turns the text into tokens; this file maps them to a small node tree that Svelte renders
// as elements and text. Raw HTML stays visible text, images become their alt text and
// address as text (nothing remote loads), and only http(s) links are links, which open
// through the confirm dialog.

import { lexer, type Token, type Tokens } from 'marked';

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

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
};

/** Resolves the few character references marked leaves in text tokens. */
export function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => ENTITIES[name] ?? _);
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
        out.push({ t: 'code', text: decodeEntities((token as Tokens.Codespan).text) });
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
