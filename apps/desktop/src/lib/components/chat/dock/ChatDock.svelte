<script lang="ts">
  // The foot of a chat (docs/design/redesign/chat.md 2.0, 2.9, 2.13, 2.14): a notice, the goal, the
  // checklist, the queue, and under them one thing: the composer, or in its place the card that waits
  // for the user, or the bar of a chat that takes no message (a card still open there comes first,
  // so it can be answered). A card that comes while the user types waits for a pause (H6); what was
  // typed stays and comes back.
  import { tick, untrack } from 'svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, chatActions, sessions, ui, worktrees } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import InteractionCard from '../../cards/InteractionCard.svelte';
  import ChatComposer from '../ChatComposer.svelte';
  import ComposerBar, { barOf, type BarKind } from './ComposerBar.svelte';
  import ComposerNotice from './ComposerNotice.svelte';
  import GoalLine from './GoalLine.svelte';
  import QueueList from './QueueList.svelte';
  import TodoLine from './TodoLine.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession;
    /** The chat's account signs in again (a refused send). */
    onSignIn: () => void;
  }

  let { chat, session, onSignIn }: Props = $props();

  /** A pause in typing, and how long a card waits for one at most. */
  const PAUSE_MS = 900;
  const WAIT_MAX_MS = 4000;

  let dock = $state<HTMLElement | null>(null);

  /** The card that was asked for (the Inbox, Ctrl+J, a notification). */
  let asked = $state<string | null>(null);
  $effect(() => {
    const request = sessions.focusRequest;
    if (request !== null && session.openCards.some((c) => c.request.id === request)) asked = request;
  });
  // That one, else the oldest.
  let wanted = $derived.by(() => {
    const open = session.openCards;
    return (open.find((c) => c.request.id === asked) ?? open[0])?.request.id ?? null;
  });

  /** The card that has the composer's place. */
  let shown = $state<string | null>(untrack(() => wanted));
  let place = $derived(session.openCards.find((c) => c.request.id === shown) ?? null);
  /** The composer takes the focus when it comes: it had it, or a card the user answered had. */
  let takesFocus = $state(true);

  $effect(() => {
    const next = wanted;
    if (next === untrack(() => shown)) return;
    // Back to the composer, from card to card, and to one that was asked for: at once.
    const now = next === null || untrack(() => shown) !== null || next === untrack(() => asked);
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const pause = Date.now() - session.parts.view.typedAt;
      if (now || pause >= PAUSE_MS || Date.now() - started >= WAIT_MAX_MS) void show(next);
      else timer = setTimeout(look, Math.max(50, PAUSE_MS - pause));
    };
    look();
    return () => clearTimeout(timer);
  });

  async function show(next: string | null): Promise<void> {
    const active = document.activeElement;
    const ours = active === null || active === document.body || dock?.contains(active) === true;
    takesFocus = ours;
    shown = next;
    // What had the focus is gone: the card has it now, so it can be read; no key answers it.
    if (next === null || !ours) return;
    await tick();
    dock?.querySelector<HTMLElement>('[data-card-kind]')?.focus({ preventScroll: true });
  }

  // ---- A chat that takes no message ----

  $effect(() => {
    if (chat.session.worktreeId) void worktrees.ensure();
  });
  let bar = $derived(
    barOf({
      archived: chat.session.archived,
      worktreeRemoved: worktrees.isRemoved(chat.session.worktreeId),
      folderMissing: app.project(chat.session.projectId)?.missing === true,
      running: session.running,
      last: session.timeline.items.at(-1),
    }),
  );

  function act(kind: BarKind): void {
    if (kind === 'archived') void chatActions.unarchive(session.id);
    else if (kind === 'folderMissing') ui.openSettings('projects');
    else ui.newChat(chat.session.projectId);
  }

  /** Opens the composer's model menu. */
  export function openModels(): void {
    const chip = dock?.querySelector<HTMLElement>('[data-chip="model"]');
    chip?.focus();
    chip?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  }
</script>

<div
  bind:this={dock}
  class="mx-auto grid w-full max-w-[748px] shrink-0 grid-cols-[minmax(0,1fr)] gap-2 px-6 pb-[18px] @max-[420px]/chat:px-4 @max-[420px]/chat:pb-3.5"
  data-dock
>
  <ComposerNotice {chat} {session} {onSignIn} />
  <GoalLine {session} />
  <TodoLine {session} />
  <QueueList {session} />
  {#if place}
    <div class="max-h-[min(60vh,560px)] overflow-y-auto rounded-xl">
      {#key place.request.id}
        <InteractionCard entry={place} focus={sessions.focusRequest === place.request.id} />
      {/key}
    </div>
  {:else if bar}
    {@const kind = bar}
    <ComposerBar {kind} busy={chatActions.busy.has(session.id)} onaction={() => act(kind)} />
  {:else}
    <div><ChatComposer {session} autofocus={takesFocus} /></div>
  {/if}
</div>
