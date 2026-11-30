// A drag between an archive's tree and the Files tree: entries of the archive dropped on a
// folder of the project are extracted there, files of the project dropped on a folder of a
// writable archive are added to it. The tree the press started in follows the pointer and asks
// here what lies under it; the drop starts the operation (archiveOps), on the user's own gesture.
// Entries dragged within their own archive's tree move there: that tree says where (`within`).
//
// Drop places are marked in the page: an archive's tree is `data-archive-drop` (its key) with
// folder rows `data-archive-folder`; a Files tree is `data-tree-base` (its folder) with rows
// `data-file-row` and the space under them `data-tree-top`.

import { SvelteMap } from 'svelte/reactivity';
import type { ArchiveWrite, RootInfo } from '$lib/ipc/bindings';
import { archiveOps } from './archiveOps.svelte';
import { writable } from './archives';
import { trees } from './filesPanel.svelte';

/** What is dragged. */
export type DragSource =
  | {
      kind: 'archive';
      key: string;
      root: RootInfo;
      path: string;
      entries: readonly number[];
      strip: string;
      names: readonly string[];
    }
  | { kind: 'files'; root: RootInfo; paths: readonly string[]; names: readonly string[] };

/** Where it would go. */
export type DropTarget =
  { kind: 'files'; base: string; folder: string } | { kind: 'archive'; key: string; folder: string };

/** An archive's tab, as a place to drop on. */
export interface ArchiveZone {
  root: RootInfo;
  path: string;
  name: string;
  write: ArchiveWrite;
}

export interface Drag {
  source: DragSource;
  x: number;
  y: number;
  over: DropTarget | null;
  /** Under the pointer, but refused: why (an archive that takes no entries). */
  refused: ArchiveWrite | null;
  /** Over its own archive's tree (which shows the label then): the folder a move goes into ("" its top), or null. */
  inside?: string | null;
  home?: boolean;
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export class ArchiveDrag {
  current = $state.raw<Drag | null>(null);
  /** The archives' tabs and the Files trees on screen. */
  readonly zones = new SvelteMap<string, ArchiveZone>();
  readonly trees = new SvelteMap<string, RootInfo>();

  /** The place under a point, and whether it takes what is dragged. */
  placeAt(
    x: number,
    y: number,
    source: DragSource,
  ): { over: DropTarget | null; refused: ArchiveWrite | null } {
    const els = typeof document === 'undefined' ? [] : document.elementsFromPoint(x, y);
    for (const el of els) {
      const zone = el.closest<HTMLElement>('[data-archive-drop]');
      if (zone) {
        if (source.kind !== 'files') return { over: null, refused: null };
        const key = zone.dataset.archiveDrop ?? '';
        const info = this.zones.get(key);
        if (!info) return { over: null, refused: null };
        if (!writable(info.write)) return { over: null, refused: info.write };
        const row = el.closest<HTMLElement>('[data-archive-folder]');
        return { over: { kind: 'archive', key, folder: row?.dataset.archiveFolder ?? '' }, refused: null };
      }
      const tree = el.closest<HTMLElement>('[data-tree-base]');
      if (tree) {
        if (source.kind !== 'archive') return { over: null, refused: null };
        const base = tree.dataset.treeBase ?? '';
        if (!this.trees.has(base.toLowerCase())) return { over: null, refused: null };
        const row = el.closest<HTMLElement>('[data-file-row]');
        if (row) {
          const path = row.dataset.fileRow ?? '';
          const folder = row.dataset.kind === 'folder' ? path : parentOf(path);
          return { over: { kind: 'files', base, folder }, refused: null };
        }
        if (el.closest('[data-tree-top]'))
          return { over: { kind: 'files', base, folder: '' }, refused: null };
        return { over: null, refused: null };
      }
    }
    return { over: null, refused: null };
  }

  /** The pointer moved while `source` is dragged. */
  move(source: DragSource, x: number, y: number): void {
    const { over, refused } = this.placeAt(x, y, source);
    this.current = { source, x, y, over, refused };
  }

  /** Over its own archive's tree (`home`): the folder a move would go into (null: none). */
  within(folder: string | null, home: boolean): void {
    const d = this.current;
    if (d && (d.inside !== folder || d.home !== home)) this.current = { ...d, inside: folder, home };
  }

  /** The drag ended without a drop. */
  cancel(): void {
    this.current = null;
  }

  /** The drop: the operation starts. */
  async drop(): Promise<void> {
    const d = this.current;
    this.current = null;
    if (!d?.over) return;
    const { source, over } = d;
    if (source.kind === 'archive' && over.kind === 'files') {
      const to = this.trees.get(over.base.toLowerCase());
      if (!to) return;
      const done = await archiveOps.extract({
        archive: { root: source.root, path: source.path },
        entries: source.entries,
        strip: source.strip,
        to,
        into: over.folder,
        place: { kind: 'files', base: to.path },
        target: over.folder || to.name,
      });
      if (done) {
        const tree = trees.of(to.path);
        if (over.folder) tree.expand(over.folder);
        void tree.list(over.folder, true);
      }
      return;
    }
    if (source.kind === 'files' && over.kind === 'archive') {
      const zone = this.zones.get(over.key);
      if (!zone) return;
      await archiveOps.add({
        archive: { root: zone.root, path: zone.path },
        from: source.root,
        sources: source.paths,
        into: over.folder,
        place: { kind: 'archive', key: over.key },
        target: over.folder ? `${nameOf(over.folder)} · ${zone.name}` : zone.name,
      });
    }
  }
}

export const archiveDrag = new ArchiveDrag();
