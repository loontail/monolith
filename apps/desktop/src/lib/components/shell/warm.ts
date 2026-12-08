// After the window started, while the user does nothing yet: the latest chats of the project in view
// have their stored events read, one at a time when the page is idle, so the first of them the user
// opens shows at once. The user's first press, key or turn of the wheel ends it for good: from then
// on a chat is read when it is pressed or asked for. Reads only; nothing reaches a CLI.

import { lastActivity } from '$lib/chats';
import { whenIdle } from '$lib/git/blames.svelte';
import { app, layout, sessions } from '$lib/stores';

/** How many chats are read ahead at most. */
export const WARM_CHATS = 4;
/** How long the window waits after its start before the first, and between two, ms. */
const AFTER_MS = 1500;
const GAP_MS = 300;
/** What the user does that ends it. */
const ACTS = ['pointerdown', 'keydown', 'wheel'] as const;

/**
 * The latest chat of the project in view whose events are not read yet, and not `tried` already (one
 * whose events could not be read is not read again: the next one is); null: none.
 */
function nextChat(tried: ReadonlySet<string>): string | null {
  const project = layout.projectId;
  if (project === null) return null;
  let next: { id: string; at: number } | null = null;
  for (const chat of app.sessions) {
    const { id, projectId, archived } = chat.session;
    if (projectId !== project || archived || tried.has(id) || sessions.get(id)?.attached === true) continue;
    const at = lastActivity(chat);
    if (next === null || at > next.at) next = { id, at };
  }
  return next?.id ?? null;
}

/** Reads the latest chats ahead until the user acts; the function returned ends it. */
export function warmChats({ after = AFTER_MS, gap = GAP_MS } = {}): () => void {
  let left = WARM_CHATS;
  /** The chats read already, or whose read failed. */
  const tried = new Set<string>();
  let ended = false;
  let wait = (): void => {};
  const end = (): void => {
    if (ended) return;
    ended = true;
    wait();
    for (const type of ACTS) window.removeEventListener(type, end, { capture: true });
  };
  for (const type of ACTS) window.addEventListener(type, end, { capture: true, passive: true });
  const step = async (): Promise<void> => {
    const id = ended || left <= 0 || !sessions.available ? null : nextChat(tried);
    if (id === null) return end();
    left--;
    tried.add(id);
    await sessions.open(id);
    if (!ended) wait = whenIdle(() => void step(), gap);
  };
  wait = whenIdle(() => void step(), after);
  return end;
}
