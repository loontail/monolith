<script lang="ts">
  // The header of a chat: its title (a fork that kept its parent's says so, as its tab does), renamed
  // in place with F2, a double click or the menu (the text itself takes the caret, at its end; the
  // bar is its place), the branch of its worktree, its account and the chat menu. The four panel
  // buttons are the shell's.
  import { untrack } from 'svelte';
  import { InlineInput, inlinePlace, Tip } from '$lib/components/ui';
  import { Branch } from '$lib/components/ui/icons';
  import { TitleEdit } from '$lib/chat/titleEdit.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { modalOpen } from '$lib/keys/modal';
  import { plainTitle } from '$lib/layout/title';
  import { layout, sessions, ui, worktrees } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import AccountChip from '../../accounts/AccountChip.svelte';
  import HeaderBar from '../../shell/HeaderBar.svelte';
  import { chatTitle } from '../../shell/registry';
  import ChatMenu from './ChatMenu.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession | undefined;
    visible: boolean;
  }

  let { chat, session, visible }: Props = $props();
  const t = i18n.t;

  // The header is its chat's own (the chat tab draws one per chat). A rename saved by the blur of a
  // field that goes with its view (Ctrl+J or a notification opened another chat in the tab) is this
  // chat's, when the props name the next one already, and reads no derived of the view coming down.
  const id = untrack(() => chat.session.id);
  const edit = new TitleEdit();
  /** The title when the edit began: what an unchanged draft is. */
  let was = '';

  let title = $derived(session?.title ?? chat.session.title);
  let shown = $derived(plainTitle(title));

  let worktreeId = $derived(chat.session.worktreeId ?? null);
  $effect(() => {
    if (worktreeId) void worktrees.ensure();
  });
  let worktree = $derived(worktrees.get(worktreeId));
  let removed = $derived(!!worktree?.removedAt);

  function rename(): void {
    if (!sessions.available || edit.editing) return;
    was = title;
    edit.begin(title);
  }

  // Rename asked for from the side bar: the header of that chat begins the edit once it shows.
  $effect(() => {
    if (visible && ui.renameAsked === id)
      untrack(() => {
        ui.renameAsked = null;
        rename();
      });
  });

  async function save(): Promise<void> {
    // Esc (or a save already done) ended the edit; the blur of the field that goes must not save.
    const next = edit.commit(was);
    if (next !== null) await sessions.rename(id, next);
  }

  function fieldKeys(event: KeyboardEvent): void {
    if (event.key === 'Enter') void save();
    else if (event.key === 'Escape') edit.cancel();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // F2, while the chat is on screen and no field has the focus.
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.defaultPrevented || !visible || modalOpen()) return;
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const at = event.target instanceof Element ? event.target : null;
    if (at?.closest('input, textarea, [contenteditable="true"], [data-own-esc]')) return;
    // Beside a page the keys are the column's that has the focus.
    if (layout.active.kind !== 'chat' && !at?.closest('[data-center-view="chat"]')) return;
    event.preventDefault();
    rename();
  }
</script>

<svelte:window {onkeydown} />

<HeaderBar>
  <!-- svelte-ignore a11y_no_static_element_interactions (F2 and the menu rename it, too) -->
  <span
    class={cn('min-w-10 truncate', shown || edit.editing ? 'font-semibold' : 'text-muted')}
    ondblclick={rename}
    {@attach (title) => inlinePlace(title.closest<HTMLElement>('[data-header]') ?? title)}
    data-chat-title
  >
    {#if edit.editing}
      <InlineInput
        bind:value={edit.draft}
        aria-label={t('shell.chat.title')}
        maxlength={200}
        onkeydown={fieldKeys}
        onblur={() => void save()}
      />
    {:else}
      {shown ? chatTitle(chat) : t('shell.tab.new')}
    {/if}
  </span>
  {#if worktree}
    <Tip text={removed ? t('shell.chat.worktreeRemoved') : worktree.path}>
      {#snippet children({ props })}
        <span
          {...props}
          class={cn(
            'flex max-w-40 min-w-0 items-center gap-1.5 text-label text-muted',
            removed && 'line-through',
          )}
          data-worktree-badge={removed ? 'removed' : 'live'}
        >
          <Branch size={14} class="shrink-0" />
          <span class="truncate">{worktree.branch.split('/').at(-1)}</span>
        </span>
      {/snippet}
    </Tip>
  {/if}
  {#snippet end()}
    <AccountChip sessionId={chat.session.id} />
    <ChatMenu {chat} {session} {rename} />
  {/snippet}
</HeaderBar>
