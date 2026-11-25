// Opening a file of a root in the centre (W3-06b): the file tab (code and text) or the
// preview tab with its viewer, from a path link, a card, Files or a picked file. A link
// with a line opens the source; images, media, data and large texts open their viewer.
// Opening is a tab only: nothing is written to a chat (C4).

import type { FsStat, ProjectId, RootInfo, WsScope } from '$lib/ipc/bindings';
import { targetId, type TabTarget } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import type { Resolved } from './links';
import { openAs } from './preview';
import { pickedFile } from './roots';

export interface OpenFileOptions {
  keep?: boolean;
  background?: boolean;
  /** The line to show (1-based). */
  line?: number | null;
  /** Text to find when no line is known (an Edit's new text). */
  find?: string | null;
  /** Open the text itself even where a viewer exists ("Open as text"). */
  asText?: boolean;
  /** Open the tree of a text file (YAML, TOML, XML; W5-05). */
  asTree?: boolean;
}

export function nameOf(target: TabTarget): string {
  return target.path.split('/').pop() || target.base.split('\\').pop() || target.base;
}

/** Opens `target` as the tab its kind wants; `stat` (when known) refines the choice. */
export function openTarget(
  target: TabTarget,
  stat: Pick<FsStat, 'kind' | 'size'> | null | undefined,
  options: OpenFileOptions = {},
): void {
  const title = nameOf(target);
  const { keep, background, line = null, find = null } = options;
  const as = options.asTree
    ? { kind: 'preview' as const }
    : options.asText
      ? { kind: 'file' as const }
      : openAs(title, stat, !!line || !!find);
  if (as.kind === 'file') {
    layout.open(
      { id: targetId('file', target), kind: 'file', title, target, line, find },
      { keep, background },
    );
    return;
  }
  layout.open(
    { id: targetId('preview', target), kind: 'preview', title, target, line },
    { keep, background },
  );
}

/** A resolved path link: folders do nothing here (they show in Files). */
export function openResolved(
  resolved: Resolved,
  line: number | null,
  options: Omit<OpenFileOptions, 'line'> = {},
): void {
  if (resolved.isDir) return;
  openTarget(resolved.target, resolved.stat, { ...options, line });
}

/** Opens a file the core made a read-only root (the app's licences), beside the project in view. */
export function openPicked(root: RootInfo, projectId: ProjectId | null): void {
  openTarget(pickedFile({ kind: 'project', id: projectId ?? '' }, root), null, { keep: true });
}

/** What a chat changed in a file, as a diff tab. */
export function openChatDiff(chatId: string, resolved: Resolved): void {
  const at = resolved.display.lastIndexOf('\\');
  const target: TabTarget = {
    scope: { kind: 'chat', id: chatId } as WsScope,
    base: at > 0 ? resolved.display.slice(0, at) : resolved.display,
    path: at > 0 ? resolved.display.slice(at + 1) : '',
  };
  layout.open(
    { id: targetId('diff', target), kind: 'diff', title: nameOf(target), chatId, target },
    { keep: true },
  );
}

/** Where a review tab opens (W4-03): at a turn, or at a file (`normPath`). */
export interface ReviewFocus {
  turn?: number;
  file?: string;
}

/** A chat's review queue as a tab (W4-03). Opening it changes nothing on disk. */
export function openReview(chatId: string, title: string, focus: ReviewFocus = {}): void {
  const target: TabTarget = { scope: { kind: 'chat', id: chatId } as WsScope, base: '', path: '' };
  layout.open(
    {
      id: `review:${chatId}`,
      kind: 'review',
      title,
      chatId,
      target,
      line: focus.turn ?? null,
      find: focus.file ?? null,
    },
    { keep: true },
  );
}
