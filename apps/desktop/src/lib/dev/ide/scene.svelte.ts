// DEV ONLY (W3-13 phase A, docs/design/ide-layout.md). The static scenes of the IDE layout
// mock: which sidebar view shows, the tabs in the title bar, which of them are on screen
// (one, or two side by side as a split pair), the right panel and the bottom panel. Nothing
// here is functional; the scenes exist to be captured by scripts/ui-snapshot.mjs (`ide-*`
// scenarios) for the user's review.

export type SidebarView = 'chats' | 'files' | 'search' | 'git';
export type TabKind = 'chat' | 'file' | 'diff' | 'git';

export interface MockTab {
  id: string;
  kind: TabKind;
  /** The tab's name (a chat tab shows its chat's title instead). */
  title: string;
  /** A faint suffix: the folder that tells two same-named tabs apart, or what a diff compares. */
  hint?: string;
  /** The fixture behind a file tab (fixtures.ts). */
  file?: string;
  /** A preview tab (single click in the tree): replaced by the next preview, shown in italics. */
  preview?: boolean;
  /** Unsaved edits of the user. */
  dirty?: boolean;
  /** Changed by a chat and not reviewed yet. */
  agent?: boolean;
}

export interface IdeScene {
  view: SidebarView;
  /** The title bar's tabs, in order; the chat tab comes first. */
  tabs: MockTab[];
  /** The tabs on screen: one, or a split pair side by side (adjacent in `tabs`). */
  shown: string[];
  /** Which of `shown` has keyboard focus (the active tab). */
  focused: number;
  /** The chat's right panel: docked beside the centre, floating over it (narrow), or closed. */
  panel: 'closed' | 'docked' | 'overlay';
  /** The bottom panel's open tab, or null while it is hidden. */
  bottom: 'terminal' | 'problems' | null;
  /** Tabs that no longer fit and moved into the "+N" menu. */
  overflow?: number;
}

const CHAT: MockTab = { id: 'chat', kind: 'chat', title: '' };
const SESSION: MockTab = { id: 'session', kind: 'file', title: 'session.rs', file: 'session', agent: true };
const RESIZE: MockTab = {
  id: 'resize',
  kind: 'file',
  title: 'resize.rs',
  file: 'resize',
  preview: true,
  agent: true,
};
const LIB_DIFF: MockTab = { id: 'lib-diff', kind: 'diff', title: 'lib.rs', hint: 'diff' };
const GIT_LOG: MockTab = { id: 'git-log', kind: 'git', title: 'Git log' };

export const SCENES: Readonly<Record<string, IdeScene>> = {
  // 1. Only the chat: its tab in the title bar replaces the breadcrumb, the search box and
  //    the chat header row; the conversation is as today.
  chat: { view: 'chats', tabs: [CHAT], shown: ['chat'], focused: 0, panel: 'closed', bottom: null },
  // 2. The chat plus two file tabs and a diff tab, the Files view, the right panel kept.
  files: {
    view: 'files',
    tabs: [CHAT, SESSION, RESIZE, LIB_DIFF],
    shown: ['session'],
    focused: 0,
    panel: 'docked',
    bottom: null,
  },
  // 3. A split: the chat and an editor side by side, joined as a pair in the strip.
  split: {
    view: 'chats',
    tabs: [CHAT, { ...SESSION, dirty: true }, { ...RESIZE, preview: false }],
    shown: ['chat', 'session'],
    focused: 1,
    panel: 'closed',
    bottom: null,
  },
  // 4. The bottom panel with a shell terminal, under the centre only.
  terminal: {
    view: 'files',
    tabs: [CHAT, SESSION, { ...RESIZE, preview: false }],
    shown: ['chat'],
    focused: 0,
    panel: 'closed',
    bottom: 'terminal',
  },
  // 5. Under 1100 px: tabs overflow into "+N", the right panel floats over the centre.
  narrow: {
    view: 'chats',
    tabs: [CHAT, { ...SESSION, dirty: true }],
    shown: ['chat'],
    focused: 0,
    panel: 'overlay',
    bottom: null,
    overflow: 2,
  },
  // 6. The Git view in the sidebar and the git log as a tab.
  git: {
    view: 'git',
    tabs: [CHAT, LIB_DIFF, GIT_LOG],
    shown: ['git-log'],
    focused: 0,
    panel: 'closed',
    bottom: null,
  },
};

/** The scene on screen (set once from the `ide:<scene>` flag). */
export const ide = $state<{ scene: IdeScene | null }>({ scene: null });
