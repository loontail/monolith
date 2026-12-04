<script lang="ts">
  // A chat: the conversation in a centred column and its dock, under the chat's head (its account
  // and menu, chat/header/ChatHead; its title is its tab's), which closes the conversation with a
  // line while it is scrolled (Transcript). Every action here is a click or a key of the user;
  // nothing is sent, resumed or answered on its own.
  import { untrack } from 'svelte';
  import { ErrorState, IconButton, LoadingState } from '$lib/components/ui';
  import { cardTitle } from '$lib/cards/decision';
  import { ArrowDown } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { modalOpen } from '$lib/keys/modal';
  import { accounts, app, keymap, sessions } from '$lib/stores';
  import ChatDock from './chat/dock/ChatDock.svelte';
  import { mediaViewer } from './chat/mediaViewer.svelte';
  import { provideChatPaths } from './chat/paths';
  import { provideRowSources } from './chat/rows/sources';
  import StopDialog from './chat/StopDialog.svelte';
  import Transcript from './chat/Transcript.svelte';
  import { fadeIn } from './home/arrival';

  // `visible`: its tab is the one on screen (a hidden chat stays mounted).
  let { chat, visible = true }: { chat: SessionListItem; visible?: boolean } = $props();
  const t = i18n.t;

  let id = $derived(chat.session.id);
  let session = $derived(sessions.get(id));
  // The steps' sources read this chat's servers and breakdown.
  provideRowSources(() => session);
  const pathMenu = provideChatPaths(untrack(() => chat.session.id));
  let cwd = $derived(session?.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null);

  // Showing a chat attaches its events (stored ones replay first). Reads only.
  $effect(() => {
    void sessions.open(id);
  });

  // ---- While it is read, and when it cannot be ----

  const PATIENCE_MS = 300;
  let empty = $derived(session === undefined || session.timeline.items.length === 0);
  let failed = $derived(session?.attachError ?? null);
  let reading = $derived(sessions.available && empty && failed === null && session?.loaded !== true);
  let slow = $state(false);
  $effect(() => {
    slow = false;
    if (!reading) return;
    const timer = setTimeout(() => (slow = true), PATIENCE_MS);
    return () => clearTimeout(timer);
  });

  let transcript: Transcript | undefined = $state();
  let dock: ChatDock | undefined = $state();
  let atEnd = $state(true);
  /** How high the dock that floats over the transcript's foot stands, px: the room kept under it. */
  let dockHeight = $state(0);

  // The chat's own account signs in again: from the line of a failed turn and a refused send.
  function signIn(): void {
    void accounts.signInAgain(chat.session.profileId);
  }

  // Ctrl+. in the chat's column (the button does the same); Esc never stops.
  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || !visible) return;
    if (keymap.match(event, { terminal: false, modal: modalOpen(), chat: true }) !== 'chat.stop') return;
    event.preventDefault();
    void sessions.stopWork(id);
  }

  // What the screen reader is told: a live finished turn or a new card, never a replay.
  let announcement = $derived(session?.parts.activity.announcement ?? null);

  // The media viewer stands over this column while the chat is on screen; it closes as it goes. It
  // loads with the first picture clicked, and stays for the focus to come back as it closes.
  let mediaUsed = $state(false);
  $effect(() => {
    if (visible && mediaViewer.keyIn(id) !== null) mediaUsed = true;
  });
  $effect(() => {
    if (visible) return mediaViewer.host(id, 'column');
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The dock (the composer, its notices, the queue) floats over the transcript's foot: the
     transcript has the chat's whole height and keeps the dock's height under its last row
     (`--dock-room`), so at its end nothing stands under the dock; what passes under it is seen
     through its frost, and beside the column as it is. -->
<section
  class="@container/chat relative flex h-full min-h-0 min-w-0 flex-col"
  aria-label={session?.title ?? chat.session.title}
  style:--dock-room="{dockHeight}px"
  {onkeydown}
  data-chat-column
>
  <!-- Started from New chat a moment ago: the conversation fades in as the composer comes down. -->
  <div class="relative min-h-0 flex-1" {@attach fadeIn(id)}>
    {#if session}
      <Transcript
        bind:this={transcript}
        {chat}
        {session}
        {cwd}
        onBottomChange={(now) => (atEnd = now)}
        onModel={() => dock?.openModels()}
        onSignIn={signIn}
      />
    {/if}
    {#if failed && empty}
      <div class="absolute inset-0 overflow-y-auto pt-[calc(var(--head-room,0px)+20px)]">
        <div class="mx-auto w-full max-w-[748px] px-6">
          <ErrorState
            scale="panel"
            title={t('chat.failed')}
            text={failed.message}
            actions={[{ label: t('line.retry'), onclick: () => void sessions.reload(id) }]}
            data-attach-failed
          />
        </div>
      </div>
    {:else if reading && slow}
      <div class="absolute inset-0 flex">
        <LoadingState scale="page" />
      </div>
    {/if}
    {#if !atEnd}
      <!-- 12 px over the dock's top: a plate on the card's ground, so no word shows through. -->
      <span
        class="absolute bottom-[calc(var(--dock-room)+12px)] left-1/2 z-sticky -translate-x-1/2 rounded-md surface-card"
      >
        <IconButton
          variant="outline"
          size="lg"
          label={t('chat.toEnd')}
          icon={ArrowDown}
          onclick={() => transcript?.toEnd()}
          data-to-end
        />
      </span>
    {/if}
  </div>
  {#if session}
    <div
      class="pointer-events-none absolute inset-x-0 bottom-0 z-sticky"
      bind:offsetHeight={dockHeight}
      data-dock-float
    >
      <ChatDock bind:this={dock} {chat} {session} {visible} onSignIn={signIn} />
    </div>
    <StopDialog {session} />
  {/if}
  <div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-live-region>
    {#if announcement}
      {#key announcement.n}
        <p>
          {announcement.kind === 'finished' || !announcement.request
            ? t('chat.announce.finished', { agent: t('line.agent') })
            : cardTitle(announcement.request, t)}
        </p>
      {/key}
    {/if}
  </div>
  {#if mediaUsed && session}
    {#await import('./chat/ChatMedia.svelte') then m}
      <m.default chatId={id} timeline={session.timeline} {visible} />
    {/await}
  {/if}
</section>
{#if pathMenu.used}
  <!-- The path menu loads the first time it opens. -->
  {#await import('./chat/PathMenu.svelte') then m}
    <m.default menu={pathMenu} sessionId={id} {cwd} />
  {/await}
{/if}
