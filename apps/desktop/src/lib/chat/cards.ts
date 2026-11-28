// Rich tool cards from structured results: what a Read showed with
// its real line numbers, an Edit's or a Write's own patch with old and new line numbers,
// the commit, push, branch and pull-request chips of a shell call, an Agent's facts and an
// MCP call's resource links. Pure data from `toolCallFinished.structured` and the result
// text; nothing here reads a file. Unknown or missing fields mean no card (the row keeps
// its text result).

import type { Value } from '$lib/ipc/client';
import type { StructuredResult } from './events';

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
const num = (v: Value | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);

// ---------------------------------------------------------------------------------------
// Read

export interface ExcerptLine {
  /** The file's own line number. */
  n: number;
  text: string;
}

/** Lines of an excerpt drawn at once, more than its box shows; the rest come a piece a frame. */
export const EXCERPT_LINES = 24;

/**
 * The Read result's lines with the numbers the CLI put in front of them (`  12\tcode` or
 * `  12→code`); lines without a number are left out. Empty when the text has none.
 */
export function readExcerpt(text: string): ExcerptLine[] {
  const out: ExcerptLine[] = [];
  for (const line of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const m = /^\s*(\d{1,9})(?:\t|\u2192)(.*)$/u.exec(line);
    if (m) out.push({ n: Number(m[1]), text: m[2] ?? '' });
  }
  return out;
}

export interface ReadFacts {
  type: 'text' | 'image' | 'pdf' | 'parts' | 'notebook' | 'unchanged';
  path: string | null;
  /** First line shown (text). */
  start: number | null;
  lines: number | null;
  total: number | null;
  /** The CLI stopped at its token cap. */
  capped: boolean;
  /** Image: the original size; PDF: its bytes. */
  width: number | null;
  height: number | null;
  bytes: number | null;
  mediaType: string | null;
  /** PDF parts: pages extracted and the first one. */
  pages: number | null;
  firstPage: number | null;
  cells: number | null;
}

const READ_TYPES = new Set(['text', 'image', 'pdf', 'parts', 'notebook', 'unchanged']);

export function readFacts(s: StructuredResult | null | undefined): ReadFacts | null {
  if (!s || s.kind !== 'read') return null;
  const type = str(s.type);
  if (!type || !READ_TYPES.has(type)) return null;
  const dims = obj(s.dimensions);
  return {
    type: type as ReadFacts['type'],
    path: str(s.filePath),
    start: num(s.startLine),
    lines: num(s.numLines),
    total: num(s.totalLines),
    capped: s.truncatedByTokenCap === true,
    width: num(dims?.originalWidth),
    height: num(dims?.originalHeight),
    bytes: num(s.originalSize),
    mediaType: str(s.mediaType),
    pages: num(s.count),
    firstPage: num(s.firstPage),
    cells: num(s.cells),
  };
}

/** The line a Read row opens at: its first shown line, when that is past the top. */
export function readLine(input: Value | undefined, s: StructuredResult | null | undefined): number | null {
  const start = readFacts(s)?.start ?? num(obj(input)?.offset);
  return start !== null && start > 1 ? start : null;
}

// ---------------------------------------------------------------------------------------
// Edit and Write: the CLI's own patch

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export function patchOf(s: StructuredResult | null | undefined): Hunk[] | null {
  if (!s || (s.kind !== 'edit' && s.kind !== 'write')) return null;
  const hunks: Hunk[] = [];
  for (const raw of list(s.patch)) {
    const h = obj(raw);
    const oldStart = num(h?.oldStart);
    const newStart = num(h?.newStart);
    if (!h || oldStart === null || newStart === null) continue;
    hunks.push({
      oldStart,
      oldLines: num(h.oldLines) ?? 0,
      newStart,
      newLines: num(h.newLines) ?? 0,
      lines: list(h.lines).filter((l): l is string => typeof l === 'string'),
    });
  }
  return hunks.length > 0 ? hunks : null;
}

export type PatchRow =
  | { kind: 'hunk'; text: string }
  | { kind: 'context' | 'add' | 'del'; old: number | null; new: number | null; text: string };

/** The patch as rows with their old and new line numbers (a unified diff's own numbering). */
export function patchRows(hunks: readonly Hunk[]): PatchRow[] {
  const rows: PatchRow[] = [];
  for (const h of hunks) {
    rows.push({ kind: 'hunk', text: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@` });
    let o = h.oldStart;
    let n = h.newStart;
    for (const line of h.lines) {
      const mark = line[0];
      const text = line.slice(1);
      if (mark === '+') rows.push({ kind: 'add', old: null, new: n++, text });
      else if (mark === '-') rows.push({ kind: 'del', old: o++, new: null, text });
      else if (mark === '\\')
        continue; // "\ No newline at end of file"
      else rows.push({ kind: 'context', old: o++, new: n++, text: mark === ' ' ? text : line });
    }
  }
  return rows;
}

/** The first line the patch added (or, without one, the first line it touched). */
export function firstChangedLine(hunks: readonly Hunk[] | null): number | null {
  if (!hunks) return null;
  const rows = patchRows(hunks);
  const added = rows.find((r) => r.kind === 'add');
  if (added && added.kind === 'add') return added.new;
  const del = rows.find((r) => r.kind === 'del');
  if (del && del.kind === 'del') {
    // A deletion: the new line that follows it.
    const hunk = hunks[0];
    return hunk ? Math.max(1, hunk.newStart) : null;
  }
  return hunks[0]?.newStart ?? null;
}

export function patchCounts(hunks: readonly Hunk[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of hunks)
    for (const l of h.lines) {
      if (l.startsWith('+')) added++;
      else if (l.startsWith('-')) removed++;
    }
  return { added, removed };
}

export interface EditFacts {
  path: string | null;
  /** Write: a new file. */
  created: boolean;
  userModified: boolean;
  /** The kept patch is only the start of it (256 KiB). */
  cut: boolean;
  gitStatus: string | null;
}

export function editFacts(s: StructuredResult | null | undefined): EditFacts | null {
  if (!s || (s.kind !== 'edit' && s.kind !== 'write')) return null;
  return {
    path: str(s.filePath),
    created: s.kind === 'write' && s.type === 'create',
    userModified: s.userModified === true,
    cut: s.patchTruncated === true,
    gitStatus: str(obj(s.gitDiff)?.status),
  };
}

// ---------------------------------------------------------------------------------------
// Shell: git chips

export type GitChip =
  | { kind: 'commit'; sha: string; branch: string | null; amend: boolean }
  | { kind: 'push'; branch: string | null }
  | { kind: 'branch'; ref: string; action: string | null }
  | { kind: 'pr'; number: number | null; action: string | null; url: string | null };

/** The commit, push, branch and pull-request chips of a shell call (`gitOperation`). */
export function gitChips(s: StructuredResult | null | undefined): GitChip[] {
  if (!s || s.kind !== 'shell') return [];
  const g = obj(s.gitOperation);
  if (!g) return [];
  const out: GitChip[] = [];
  const commit = obj(g.commit);
  const sha = str(commit?.sha);
  if (commit && sha && /^[0-9a-f]{4,64}$/iu.test(sha))
    out.push({
      kind: 'commit',
      sha: sha.slice(0, 7),
      branch: str(commit.branch),
      amend: commit.kind === 'amended',
    });
  const push = obj(g.push);
  if (push) out.push({ kind: 'push', branch: str(push.branch) });
  const branch = obj(g.branch);
  const ref = str(branch?.ref);
  if (branch && ref) out.push({ kind: 'branch', ref, action: str(branch.action) });
  const pr = obj(g.pr);
  if (pr) {
    const url = str(pr.url);
    out.push({
      kind: 'pr',
      number: num(pr.number),
      action: str(pr.action),
      url: url && /^https?:\/\//iu.test(url) ? url : null,
    });
  }
  return out;
}

export interface ShellFacts {
  interrupted: boolean;
  backgroundTaskId: string | null;
  /** The CLI's own reading of the exit code ("No matches found"). */
  returnCode: string | null;
  /** Where the CLI kept a long output (shown, never opened). */
  persistedPath: string | null;
  persistedBytes: number | null;
}

export function shellFacts(s: StructuredResult | null | undefined): ShellFacts | null {
  if (!s || s.kind !== 'shell') return null;
  return {
    interrupted: s.interrupted === true,
    backgroundTaskId: str(s.backgroundTaskId),
    returnCode: str(s.returnCodeInterpretation),
    persistedPath: str(s.persistedOutputPath),
    persistedBytes: num(s.persistedOutputSize),
  };
}

// ---------------------------------------------------------------------------------------
// Agent

export interface AgentFacts {
  status: string;
  agentType: string | null;
  model: string | null;
  tools: number | null;
  tokens: number | null;
  durationMs: number | null;
  added: number | null;
  removed: number | null;
  worktreePath: string | null;
}

export function agentFacts(s: StructuredResult | null | undefined): AgentFacts | null {
  if (!s || s.kind !== 'agent') return null;
  const stats = obj(s.toolStats);
  return {
    status: str(s.status) ?? '',
    agentType: str(s.agentType),
    model: str(s.resolvedModel),
    tools: num(s.totalToolUseCount),
    tokens: num(s.totalTokens),
    durationMs: num(s.totalDurationMs),
    added: num(stats?.linesAdded),
    removed: num(stats?.linesRemoved),
    worktreePath: str(s.worktreePath),
  };
}

// ---------------------------------------------------------------------------------------
// MCP resource links

export interface ResourceLink {
  name: string;
  title: string | null;
  uri: string;
  mimeType: string | null;
  size: number | null;
  /** A `file:` URI on a local drive as a Windows path (a link when it is in the roots). */
  path: string | null;
  /** An http(s) address (through the link dialog). */
  href: string | null;
}

/** `file:///C:/a/b.png` as `C:\a\b.png`; null for a share, another host or not a file URI. */
export function fileUriPath(uri: string): string | null {
  const m = /^file:\/\/(?:localhost)?\/([A-Za-z]:\/[^?#]*)$/iu.exec(uri.trim());
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1]).replaceAll('/', '\\');
  } catch {
    return null;
  }
}

export function resourceLinks(s: StructuredResult | null | undefined): ResourceLink[] {
  if (!s || s.kind !== 'mcp') return [];
  const out: ResourceLink[] = [];
  for (const raw of list(s.resourceLinks)) {
    const l = obj(raw);
    const uri = str(l?.uri);
    const name = str(l?.name);
    if (!l || !uri || !name) continue;
    out.push({
      name,
      title: str(l.title),
      uri,
      mimeType: str(l.mimeType),
      size: num(l.size),
      path: fileUriPath(uri),
      href: /^https?:\/\//iu.test(uri) ? uri : null,
    });
  }
  return out;
}
