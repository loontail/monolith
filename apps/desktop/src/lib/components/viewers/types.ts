// What every preview viewer gets (W3-06b; files-editor.md 2.11): the root and the file, what
// `fs_stat` said (a new version when the file changed on disk: the viewer reads it again and keeps
// its place where it can), whether its tab is on screen (a hidden viewer pauses: no reads, no
// watching), and where its facts go: the file popover lists them, the viewer shows none itself.

import type { Component } from 'svelte';
import type { FsStat, RootInfo } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import type { ViewerFact } from '$lib/workspace/fileFacts';
import type { ViewerKind } from '$lib/workspace/preview';

export type { ViewerFact };

export interface ViewerProps {
  root: RootInfo;
  target: TabTarget;
  stat: FsStat;
  viewer: ViewerKind;
  visible: boolean;
  /** The line a link asked for (the line viewer scrolls to it). */
  line?: number | null;
  /** What the viewer knows of the file, for the popover; called again when it learns more. */
  onfacts?: (facts: readonly ViewerFact[]) => void;
}

export type ViewerModule = { default: Component<ViewerProps> };

/** Each viewer is its own chunk, loaded when a tab of its kind first shows. */
export const VIEWERS: Readonly<Record<ViewerKind, () => Promise<ViewerModule>>> = {
  image: () => import('./ImageViewer.svelte'),
  svg: () => import('./ImageViewer.svelte'),
  video: () => import('./MediaViewer.svelte'),
  audio: () => import('./MediaViewer.svelte'),
  markdown: () => import('./MarkdownViewer.svelte'),
  json: () => import('./JsonViewer.svelte'),
  table: () => import('./TableViewer.svelte'),
  lines: () => import('./LinesViewer.svelte'),
  hex: () => import('./HexViewer.svelte'),
  pdf: () => import('./PdfViewer.svelte'),
  html: () => import('./HtmlViewer.svelte'),
  data: () => import('./DataViewer.svelte'),
  archive: () => import('./ArchiveViewer.svelte'),
  document: () => import('./DocumentViewer.svelte'),
  office: () => import('./OfficeViewer.svelte'),
  epub: () => import('./EpubViewer.svelte'),
  notebook: () => import('./NotebookViewer.svelte'),
  font: () => import('./FontViewer.svelte'),
  picture: () => import('./ImageViewer.svelte'),
  tree: () => import('./JsonViewer.svelte'),
  model: () => import('./ModelViewer.svelte'),
  cad: () => import('./CadViewer.svelte'),
  external: () => import('./ExternalViewer.svelte'),
};
