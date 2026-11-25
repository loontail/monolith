// The rows that find a file (docs/design/redesign/shell.md 2.4, 2.9): the + menu's File step and
// Search list the same ones. Pure; search/finder.svelte.ts asks the core.

import type { QuickOpenItem } from '$lib/ipc/bindings';
import { pathKey, type TabRef } from '$lib/layout/strip';
import { splitPath, type RecentFile } from '$lib/workspace/quickOpen';

/** Rows while nothing is typed. */
export const EMPTY_ROWS = 8;

export interface FileRow {
  /** The root's folder, as tab targets name it. */
  readonly base: string;
  readonly path: string;
  readonly name: string;
  /** The folder it is in; '' at the root's top. */
  readonly folder: string;
  /** The parts of the name that match what is typed, [start, end). */
  readonly match: readonly (readonly [number, number])[];
}

/** Neighbouring positions as ranges, shifted to the left by `from`; what lies before it is left out. */
export function ranges(positions: readonly number[], from = 0): [number, number][] {
  const out: [number, number][] = [];
  for (const position of positions) {
    const at = position - from;
    if (at < 0) continue;
    const last = out.at(-1);
    if (last && last[1] === at) last[1] = at + 1;
    else out.push([at, at + 1]);
  }
  return out;
}

/** A file as a row; `positions` are the matched characters of its path. */
export function fileRow(base: string, path: string, positions: readonly number[] = []): FileRow {
  const { dir, name } = splitPath(path);
  return { base, path, name, folder: dir.replace(/\/$/u, ''), match: ranges(positions, dir.length) };
}

/** The index's answer, best first. */
export const foundRows = (base: string, items: readonly QuickOpenItem[]): FileRow[] =>
  items.filter((item) => !item.isDir).map((item) => fileRow(base, item.path, item.positions));

export interface EmptyInput {
  projectId: string;
  /** The open tabs, the most recently used first; the one on screen is not offered. */
  open: readonly TabRef[];
  /** Files picked here before, the last one first. */
  picked: readonly RecentFile[];
  /** The files at the top of the project's folder. */
  top: { base: string; names: readonly string[] } | null;
}

/**
 * What is listed while nothing is typed: the project's open files by recency, then earlier picks;
 * without any of them the folder's own files.
 */
export function emptyRows({ projectId, open, picked, top }: EmptyInput): FileRow[] {
  const rows = new Map<string, FileRow>();
  const add = (base: string, path: string) => {
    const key = `${pathKey(base)}|${pathKey(path)}`;
    if (path !== '' && rows.size < EMPTY_ROWS && !rows.has(key)) rows.set(key, fileRow(base, path));
  };
  for (const tab of open)
    if (tab.projectId === projectId && tab.target && isFile(tab)) add(tab.target.base, tab.target.path);
  for (const file of picked) add(file.base, file.path);
  if (rows.size === 0 && top) for (const name of top.names) add(top.base, name);
  return [...rows.values()];
}

/** A tab that shows a file: as text, in a viewer, or a local page. */
const isFile = (tab: TabRef): boolean =>
  tab.kind === 'file' || tab.kind === 'preview' || tab.kind === 'browser';
