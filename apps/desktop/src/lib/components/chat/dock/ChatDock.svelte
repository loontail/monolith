<script lang="ts">
  // The foot of a chat: a notice, the goal, the queue, and under them one thing: the composer, or in
  // its place the card that waits for the user, or the bar of a chat that takes no message (a card
  // still open there comes first, so it can be answered). A card that comes while the user types
  // waits for a pause; what was typed stays and comes back. The focus goes to the card only from the
  // composer or from nowhere, and back to the composer after it.
  import { tick, untrack } from 'svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, chatActions, sessions, ui, worktrees } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import CardDock from '../../cards/CardDock.svelte';
  import { arrive } from '../../home/arrival';
  import ChatComposer from '../ChatComposer.svelte';
  import { glide } from '../columnGlide';
  import ComposerBar, { barOf, type BarKind } from './ComposerBar.svelte';
  import ComposerNotice from './ComposerNotice.svelte';
  import GoalLine from './GoalLine.svelte';
  import QueueList from './QueueList.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession;
    /** Its tab is the one on screen. */
    visible?: boolean;
    /** The chat's account signs in again (a refused send). */
    onSignIn: () => void;
  }

  let { chat, session, visible = true, onSignIn }: Props = $props();

  /** A pause in typing, and how long a card waits for one at most. */
  const PAUSE_MS = 900;
  const WAIT_MAX_MS = 4000;

  let dock = $state<HTMLElement | null>(null);

  /** The card that was asked for (the Inbox, Ctrl+J, a notification): shown at once, focused once. */
  let asked = $state<string | null>(null);
  $effect(() => {
    const request = sessions.focusRequest;
    if (request !== null && session.openCards.some((c) => c.request.id === request)) asked = request;
  });
  let wanted = $derived(session.parts.cards.current?.request.id ?? null);

  /** The card that has the composer's place. */
  let shown = $state<string | null>(untrack(() => wanted));
  let place = $derived(session.openCards.find((c) => c.request.id === shown) ?? null);
  /** The composer takes the focus when it comes: it had it, or a card the user answered had. */
  let takesFocus = $state(true);

  // The card left with its answer (or went): before the composer comes back, where the focus is
  // says whether it takes it. In the card, or nowhere (a button that was pressed went with it):
  // the composer has it again; somewhere else in the window: it stays there.
  let carded = untrack(() => place) !== null;
  $effect.pre(() => {
    const now = place !== null;
    if (carded && !now) takesFocus = focusIsOurs();
    carded = now;
  });

  /** The focus is in the dock, or nowhere. */
  function focusIsOurs(): boolean {
    const active = document.activeElement;
    return active === null || active === document.body || dock?.contains(active) === true;
  }

  $effect(() => {
    const next = wanted;
    const now = asked !== null && next === asked;
    if (next === untrack(() => shown)) {
      if (now) void untrack(() => show(next, true));
      return;
    }
    // Back to the composer, from card to card, and to one that was asked for: at once.
    const at = now || next === null || untrack(() => shown) !== null;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const pause = Date.now() - session.parts.view.typedAt;
      if (at || pause >= PAUSE_MS || Date.now() - started >= WAIT_MAX_MS) void show(next, now);
      else timer = setTimeout(look, Math.max(50, PAUSE_MS - pause));
    };
    look();
    return () => clearTimeout(timer);
  });

  async function show(next: string | null, forced: boolean): Promise<void> {
    const ours = focusIsOurs();
    takesFocus = ours;
    shown = next;
    if (forced) {
      asked = null;
      sessions.focusRequest = null;
    }
    // What had the focus elsewhere keeps it, unless the card was asked for; no key answers it.
    if (next === null || !(ours || forced)) return;
    await tick();
    // The card's frame; a card that opens on Deny moves it there once Deny takes a press.
    dock?.querySelector<HTMLElement>('[data-decision]')?.focus({ preventScroll: true });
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

<!-- 16 px under a card, a bar or the composer's rail in the composer's place: the rail's foot on the
     line of a panel's foot beside it (StickyFoot), whose commit button stands in its corner. What it
     holds glides with the transcript's column as the right panel opens or closes beside it; the dock
     itself, which paints the island's frost under the composer's foot (styles/theme.css), stands
     where it is laid out. -->
<div
  bind:this={dock}
  class={[
    'pointer-events-auto mx-auto w-full max-w-[748px] shrink-0 px-6 @max-[420px]/chat:px-4',
    place || bar ? 'pb-4 @max-[420px]/chat:pb-3.5' : 'pb-4',
  ]}
  data-dock
>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-2" {@attach glide}>
    <ComposerNotice {chat} {session} {onSignIn} />
    <GoalLine {session} />
    <QueueList {session} />
    {#if place}
      <CardDock {session} entry={place} {visible} />
    {:else if bar}
      {@const kind = bar}
      <ComposerBar {kind} busy={chatActions.busy.has(session.id)} onaction={() => act(kind)} />
    {:else}
      <!-- Started from New chat a moment ago: it comes down from the card's place. -->
      <div {@attach arrive(session.id)}><ChatComposer {session} autofocus={takesFocus} /></div>
    {/if}
  </div>
</div>
