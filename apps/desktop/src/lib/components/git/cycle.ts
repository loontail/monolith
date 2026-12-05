// F6 in Git: the focus goes round the tab's refs, its graph (or a file standing in its place) and
// the right column beside it, the same way from each of them. The column stands outside the tab, so
// it asks for this itself (RightPanel).

const FIRST = '[tabindex="0"], button:not(:disabled), textarea';

/** The Git tab on screen. */
function gitTab(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>('[data-git-tab]');
  return [...all].find((el) => !el.closest('[inert]')) ?? null;
}

/**
 * The refs while they show, the graph and the right column while it shows: each one's content, not
 * the tools of its head.
 */
function parts(root: HTMLElement): HTMLElement[] {
  const of = (selector: string) => root.querySelector<HTMLElement>(selector);
  const first = (el: Element | null | undefined) => el?.querySelector<HTMLElement>(FIRST) ?? null;
  const refs = of('[data-git-refs]');
  const column = document.querySelector<HTMLElement>('aside[data-panel][data-panel-place="git"]');
  return [
    refs && refs.offsetParent !== null ? refs.querySelector<HTMLElement>('[role="listbox"]') : null,
    of('[data-git-rows]') ?? first(of('[data-git-file]')),
    first(column?.querySelector('[data-git-scroll]')) ?? first(column?.querySelector('[data-panel-body]')),
  ].filter((el): el is HTMLElement => el !== null);
}

/**
 * F6 (1) or Shift+F6 (-1) in the Git tab or the column beside it: the focus to the next part, the
 * first from outside them. False where no Git tab is on screen.
 */
export function cycleGit(step: 1 | -1): boolean {
  const root = gitTab();
  if (!root) return false;
  const all = parts(root);
  const here = all.findIndex((el) => {
    const part = el.closest('[data-git-refs], [data-git-graph], [data-git-file], aside[data-panel]');
    return part?.contains(document.activeElement) ?? false;
  });
  const next = all[here < 0 ? 0 : (here + step + all.length) % all.length];
  next?.focus();
  return next !== undefined;
}
