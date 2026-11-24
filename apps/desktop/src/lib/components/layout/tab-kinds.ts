// The centre's tab views (W3-13 phase B): one entry per CENTER_TAB_KINDS id
// (stores/ui.svelte.ts), enforced by the type. A work package that fills a kind swaps its
// component here with one line: W3-14 the editor for `file`, W4-03 the review for `diff` and
// `review`, W4-04 the repository view for `gitRepo` (filled), W4-08b the browser. W3-06b fills
// `preview`.

import type { Component } from 'svelte';
import type { TabKind, TabRef } from '$lib/layout/tabs';
import EditorTab from '../workspace/EditorTab.svelte';
import ChatTabView from './ChatTabView.svelte';
import RepoTab from '../git/RepoTab.svelte';
import PlaceholderTabView from './PlaceholderTabView.svelte';
import PreviewTab from '../workspace/PreviewTab.svelte';
import ReviewTab from '../workspace/ReviewTab.svelte';

export interface TabViewProps {
  tab: TabRef;
  /** The tab is the one on screen (views pause work and keys while hidden). */
  visible: boolean;
}

export const CENTER_TAB_VIEWS: Readonly<Record<TabKind, Component<TabViewProps>>> = {
  chat: ChatTabView,
  // W3-14: the editor (CodeMirror, in its own chunk).
  file: EditorTab,
  // W3-06b: images, media, Markdown, JSON, CSV, large texts and hex (lazy viewers).
  preview: PreviewTab,
  // W4-03: one file's changes by a chat (`diff`), and a chat's review queue (`review`).
  diff: ReviewTab,
  review: ReviewTab,
  // W4-04: a repository's history (its commit graph), changes, branches and worktrees.
  gitRepo: RepoTab,
  // W4-08b: the browser. Nothing opens it yet.
  browser: PlaceholderTabView,
};
