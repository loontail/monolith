<script lang="ts">
  // A chat's own head, a slim row of 44 at the top of its island with no title (its tab has it):
  // at its start the chat's account chip, after it the branch of its worktree, at its end the chat
  // menu. New chat's (`chat` none) has its account chip alone in the same place, the account its
  // chat will start under, picked for this draft in this project, so nothing moves on Send. It is the
  // chat's pane head: what scrolls under it ends on the line at its foot, and is seen through its frost
  // while it is scrolled (`scrollEdge`). Where the island is short of room the account's name is cut first, down to about
  // five letters, then the chip's words give way, then the branch's name: only its sign is left, the
  // name and the path in its tooltip; both come back once the row's free room holds them
  // (`data-header`, `data-header-room`). While the right panel floats over the chat's right side, the
  // menu stands 8 px before the panel's edge. A chat's head stands on the transcript's column where
  // the island is wider. Its account actions are the
  // chip's menu's alone, far from the limit's line at the transcript's foot (hard constraint 5),
  // which is why it is not a shell file.
  import { Bar, CutText, Tip } from '@monolith/design-system';
  import { Branch } from '@monolith/design-system/icons';
  import { tabRename } from '$lib/chat/titleEdit.svelte';
  import { composerProject } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, app, layout, sessions, ui, worktrees } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import AccountChip from '../../accounts/AccountChip.svelte';
  import { glide } from '../columnGlide';
  import ChatMenu from './ChatMenu.svelte';

  /** `chat`: the chat whose head this is; none: New chat's. */
  let {
    chat = null,
    over = false,
  }: {
    chat?: SessionListItem | null;
    /** It stands over the transcript, which runs under it (`Bar` `over`). */
    over?: boolean;
  } = $props();
  const t = i18n.t;
  const home = sessions.home;
  /** What the branch's name needs beside it, and what the row keeps to spare before it comes back, px. */
  const GAP = 6;
  const SPARE = 4;

  // New chat's account: the draft's pick in its project, else what the project was used with, else
  // the latest chats' (`accounts.resolve`), as New chat starts it.
  let projectId = $derived(
    chat === null ? (composerProject(app.projects, app.sessions, ui.composerProjectId)?.id ?? null) : null,
  );
  let account = $derived(
    chat === null ? accounts.resolve(home.pickFor(projectId), projectId, app.sessions) : null,
  );

  /** The head's gap, which stands before the room under the panel as before each of its parts, px. */
  const BAR_GAP = 8;
  /**
   * The room the right panel takes over the island's right side while it floats there (as wide as it
   * is on screen), less the gap before it, px: the menu stands 8 px before the panel's edge, as far as
   * it stands from the island's edge without one.
   */
  let under = $derived(layout.floats && layout.panelShown ? Math.max(0, layout.panelSize - BAR_GAP) : 0);

  let worktreeId = $derived(chat?.session.worktreeId ?? null);
  $effect(() => {
    if (worktreeId) void worktrees.ensure();
  });
  let worktree = $derived(worktrees.get(worktreeId));
  let removed = $derived(!!worktree?.removedAt);
  let branch = $derived(worktree?.branch.split('/').at(-1) ?? '');

  // ---- The branch's name gives way last ----

  let badge = $state<HTMLElement | null>(null);
  let named = $state<HTMLElement | null>(null);
  /** Only its sign shows. */
  let narrow = $state(false);
  /** Its own width with the name, when that last showed. */
  let wide = 0;
  // Another name is tried again.
  $effect(() => {
    void branch;
    narrow = false;
  });
  $effect(() => {
    const header = badge?.closest('[data-header]');
    const room = header?.querySelector<HTMLElement>('[data-header-room]');
    const [shown, name] = [badge, named];
    if (!header || !room || !shown || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      if (!narrow && name) {
        const hidden = Math.max(0, name.scrollWidth - name.clientWidth);
        if (hidden <= 1) return;
        wide = shown.clientWidth + hidden;
        narrow = true;
      } else if (narrow && room.clientWidth >= wide + GAP + SPARE) narrow = false;
    };
    const watch = new ResizeObserver(fit);
    watch.observe(header);
    watch.observe(room);
    watch.observe(shown);
    if (name) watch.observe(name);
    return () => watch.disconnect();
  });
</script>

<!-- On the ends of the transcript's column (748 with its 24 px sides, narrower with the island): the
     account's mark over the first letter of the transcript or the new chat's card, the menu's icon
     over its last. Under the panel that floats over it the menu stands 8 px from the panel's edge.
     A chat's row glides with the transcript's column as the right panel opens or closes beside it;
     the head's own ground stays. New chat's moves at once, as its card does. -->
<Bar
  inset="transcript"
  style={under > 0 ? '--bar-end: 8px' : undefined}
  {over}
  data-header
  data-chat-head={chat?.session.id ?? 'new'}
  data-measure="chat-head"
>
  <div
    class="flex min-w-0 flex-1 items-center gap-2 self-stretch"
    {@attach chat ? glide : undefined}
    data-chat-head-row
  >
    {#if chat}
      {@const id = chat.session.id}
      <AccountChip sessionId={id} />
      {#if worktree}
        <Tip
          text={removed
            ? t('shell.chat.worktreeRemoved')
            : narrow
              ? `${branch}, ${worktree.path}`
              : worktree.path}
        >
          {#snippet children({ props })}
            <span
              {...props}
              bind:this={badge}
              class={cn(
                'flex max-w-name items-center gap-1.5 text-label text-muted',
                // It gives way after the chip's words.
                narrow ? 'shrink-0' : 'min-w-0 shrink',
                removed && 'line-through',
              )}
              data-worktree-badge={removed ? 'removed' : 'live'}
            >
              <Branch size={14} class="shrink-0" />
              {#if narrow}
                <span class="sr-only">{branch}</span>
              {:else}
                <span
                  class="grid min-w-0"
                  {@attach (box) => {
                    named = box.firstElementChild as HTMLElement | null;
                    return () => (named = null);
                  }}
                >
                  <CutText text={branch} />
                </span>
              {/if}
            </span>
          {/snippet}
        </Tip>
      {/if}
      <!-- The room the row has to spare, which the chip's words and the branch's name measure to come
         back. -->
      <span class="min-w-2 flex-1" aria-hidden="true" data-header-room></span>
      <ChatMenu {chat} session={sessions.get(id)} rename={() => tabRename.ask(id)} />
      {#if under > 0}
        <!-- Under the floating panel: the menu stands at its edge. -->
        <span class="shrink-0" style:width="{under}px" aria-hidden="true" data-chat-head-under></span>
      {/if}
    {:else}
      {#if account}
        <AccountChip value={account} onpick={(id) => home.pickAccount(id, projectId)} />
      {/if}
      <span class="min-w-2 flex-1" aria-hidden="true" data-header-room></span>
    {/if}
  </div>
</Bar>
