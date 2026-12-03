<script lang="ts">
  // The head tab's end of the frame row (TitleBar), the one place of a chat's own controls now that a
  // chat has no header: while the chat shows (its tab, or its column beside a page), the branch of
  // its worktree, its account chip and the chat menu; while New chat is the tab on screen, the account
  // its chat will start under, picked for this draft in this project (what New chat's header had).
  // Nothing for other tabs. Where the row is short of room the documents' tabs give way first, then
  // the chip's words (AccountChip), then the branch's name: only its sign is left, the name and the
  // path in its tooltip; both come back once the row's free room holds them. Its account actions are
  // the chip's menu's alone (hard constraint 5), which is why it is not a shell file.
  import { CutText, Tip } from '$lib/components/ui';
  import { Branch } from '$lib/components/ui/icons';
  import { tabRename } from '$lib/chat/titleEdit.svelte';
  import { composerProject } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, layout, sessions, ui, worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import AccountChip from '../../accounts/AccountChip.svelte';
  import ChatMenu from './ChatMenu.svelte';

  const t = i18n.t;
  const home = sessions.home;
  /** What the branch's name needs beside it, and what the row keeps to spare before it comes back, px. */
  const GAP = 6;
  const SPARE = 4;

  let chat = $derived(layout.chatOnScreen ? (app.chat(layout.chatOnScreen) ?? null) : null);
  let draft = $derived(chat === null && layout.active.kind === 'new');

  // New chat's account: the draft's pick in its project, else what the project was used with, else
  // the latest chats' (`accounts.resolve`), as New chat starts it.
  let projectId = $derived(
    draft ? (composerProject(app.projects, app.sessions, ui.composerProjectId)?.id ?? null) : null,
  );
  let account = $derived(draft ? accounts.resolve(home.pickFor(projectId), projectId, app.sessions) : null);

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

{#if chat}
  {@const id = chat.session.id}
  <div class="flex min-w-0 shrink-[0.01] items-center gap-1.5" data-chat-end={id}>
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
              'flex max-w-40 items-center gap-1.5 text-label text-muted',
              // It gives way after the chip's words.
              narrow ? 'shrink-0' : 'min-w-0 shrink-[0.0001]',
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
    <AccountChip sessionId={id} />
    <ChatMenu {chat} session={sessions.get(id)} rename={() => tabRename.ask(id)} />
  </div>
{:else if draft && account}
  <div class="flex min-w-0 shrink-[0.01] items-center" data-chat-end="new">
    <AccountChip value={account} onpick={(id) => home.pickAccount(id, projectId)} />
  </div>
{/if}
