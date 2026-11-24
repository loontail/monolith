// Line ranges and review comments as composer drafts (W4-03; ux-patterns §7.4): "Add to chat"
// and "Edit with Claude…" on an editor's selection become `@<path>#<a>-<b>`, and the review's
// line comments become one draft. Dardanus only writes the text into the draft (C4): what the
// box shows is what is sent, and only with Send.

import type { EditorState } from '@codemirror/state';
import { mentionPath } from './mentions';

export interface LineRange {
  /** 1-based, both included. */
  from: number;
  to: number;
}

/** The lines the main selection covers: a selection that ends before a line's text leaves it out. */
export function selectedLines(state: Pick<EditorState, 'doc' | 'selection'>): LineRange {
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  const last = state.doc.lineAt(sel.to);
  const to = !sel.empty && sel.to === last.from && last.number > first.number ? last.number - 1 : last.number;
  return { from: first.number, to };
}

/** `@src/main.rs#3-7`, quoted when the path holds a space. */
export function rangeMention(path: string, range: LineRange): string {
  const text = `${path}#${range.from}-${range.to}`;
  return /\s/u.test(path) ? `@"${text}"` : `@${text}`;
}

/** Adds text to a draft, on a line of its own when the draft holds text. */
export function appendBlock(draft: string, text: string): string {
  if (!draft.trim()) return text;
  return `${draft.replace(/\s+$/u, '')}\n\n${text}`;
}

/** A comment on a line of a change. */
export interface LineComment {
  /** The file, as the tool named it. */
  readonly path: string;
  /** Its line in the change's new side (1-based), or null when the change has no numbers. */
  readonly line: number | null;
  /** The line's text, so the comment still fits when lines moved. */
  readonly text: string;
  readonly comment: string;
}

/** The comments as one draft: a line each, with the file's range and the line's own text. */
export function commentsDraft(comments: readonly LineComment[], cwd: string | null): string {
  const rows = comments.map((c) => {
    const path = mentionPath(c.path.replaceAll('/', '\\'), cwd);
    const at = c.line === null ? rangeless(path) : rangeMention(path, { from: c.line, to: c.line });
    const quoted = c.text.trim().replaceAll('`', "'").slice(0, 160);
    return `- ${at}${quoted ? ` (\`${quoted}\`)` : ''}: ${c.comment.trim()}`;
  });
  return `Review comments:\n${rows.join('\n')}\n`;
}

const rangeless = (path: string) => (/\s/u.test(path) ? `@"${path}"` : `@${path}`);
