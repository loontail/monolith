<script lang="ts">
  // The foot of a chat (docs/design/redesign/chat.md 2.0, 2.13, 2.14): a notice, the checklist, the
  // queue, and under them one thing: the composer, or in its place the card that waits for the user,
  // or the bar of a chat that takes no message (an archived one; a card still open there comes
  // first, so it can be answered). A card that comes while the user types waits for a pause (H6);
  // what was typed stays and comes back. The focus goes to the card only from the composer or from
  // nowhere, and back to the composer after it.
  import { tick, untrack } from 'svelte';
  import { Archive } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import CardDock from '../../cards/CardDock.svelte';
  import ChatComposer from '../ChatComposer.svelte';
  import ComposerBar from './ComposerBar.svelte';
  import ComposerNotice from './ComposerNotice.svelte';
  import QueueList from './QueueList.svelte';
  import TodoLine from './TodoLine.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession;
    /** Its tab is the one on screen. */
    visible?: boolean;
    /** The chat's account signs in again (a refused send). */
    onSignIn: () => void;
  }

  let { chat, session, visible = true, onSignIn }: Props = $props();
  const t = i18n.t;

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
  <ComposerNotice {session} {onSignIn} />
  <TodoLine {session} />
  <QueueList {session} />
  {#if place}
    <CardDock {session} entry={place} {visible} />
  {:else if chat.session.archived}
    <ComposerBar
      icon={Archive}
      text={t('lifecycle.bar.archived')}
      action={{
        label: t('lifecycle.unarchive'),
        busy: chatActions.busy.has(chat.session.id),
        onclick: () => void chatActions.unarchive(chat.session.id),
      }}
      data-bar="archived"
    />
  {:else}
    <div><ChatComposer {session} autofocus={takesFocus} /></div>
  {/if}
</div>
