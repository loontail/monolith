<script lang="ts">
  // A chat inside an expanded project (docs/research/discovery-2026-11-22/ux-audit.md P0-6):
  // under the project's tree line, the account's avatar (W3-04, hidden with one account),
  // the state, then the title in muted, smaller type than the project's name. The open chat
  // is bright, with a short bar on the tree line. Badges come from the sidebar slots
  // (./sidebar/slots.ts). The accessible name is "title, account, state" (profiles.md 3.7,
  // T7), then what the glyphs and badges say. Hovering (or focusing) the row shows Archive
  // (Unarchive for an archived chat) and a ⋯ menu with the chat's lifecycle actions (W3-08,
  // ux-audit P1-8); each runs on the click. W3-01b: an idle chat whose background work runs on
  // reads "Background", as its chat tab does; the number is a trailing badge.
  import Archive from '@lucide/svelte/icons/archive';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { showsBackground } from '$lib/activity/aggregates';
  import { rowState, type ChatState } from '$lib/chats';
  import { lifecycleActions } from '$lib/chat/lifecycleMenu';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { chatActions, layout, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import LifecycleMenuItems from './chat/lifecycle/LifecycleMenuItems.svelte';
  import IconButton from './IconButton.svelte';
  import { CHAT_ROW_SLOTS, type ChatRowSlots } from './sidebar/slots';
  import StateIcon from './StateIcon.svelte';

  let { item, slots = CHAT_ROW_SLOTS }: { item: SessionListItem; slots?: ChatRowSlots } = $props();
  const t = i18n.t;
  const uid = $props.id();
  const STATE_LABEL: Readonly<Record<ChatState, MessageKey>> = {
    working: 'chat.state.working',
    attention: 'chat.state.attention',
    error: 'chat.state.error',
    interrupted: 'chat.state.interrupted',
    result: 'chat.state.result',
    idle: 'chat.state.idle',
  };
  let selected = $derived(ui.chatId === item.session.id);
  let chatState = $derived(rowState(item, ui.unseen.has(item.session.id)));
  let background = $derived(showsBackground(chatState, sessions.activity.backgroundOf(item.session.id)));
  let name = $derived(
    [
      item.session.title,
      item.profileLabel,
      i18n.t(background ? 'activity.state.background' : STATE_LABEL[chatState]),
    ]
      .filter((s) => s !== '')
      .join(', '),
  );
  let menuOpen = $state(false);
  let archived = $derived(item.session.archived);
  let busy = $derived(chatActions.busy.has(item.session.id));
  let actions = $derived(menuOpen ? lifecycleActions(item, null, 'row', sessions.available, busy) : []);
  let title = $derived(item.session.title || t('lifecycle.delete.untitled'));

  /** Keeps the chat as a tab of its own in its project's set (W3-13 phase B). */
  function openInTab(): void {
    layout.use(item.session.projectId);
    layout.openChatTab(item.session.id);
    ui.openChat(item.session.id, item.session.projectId);
  }
</script>

<div
  class={cn(
    'group/chat relative flex h-[30px] items-center rounded-md transition-colors duration-150 hover:bg-hover',
    selected && 'bg-selected',
    menuOpen && 'bg-hover',
  )}
  data-chat-row-wrap={item.session.id}
>
  <button
    type="button"
    class={cn(
      'group relative flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-md pr-2 pl-1.5 text-left text-[12.5px] text-muted-foreground transition-colors duration-150 group-focus-within/chat:pr-[60px] group-hover/chat:pr-[60px] group-hover/chat:text-foreground',
      selected && 'text-foreground',
      menuOpen && 'pr-[60px]',
    )}
    aria-current={selected ? 'page' : undefined}
    aria-labelledby="{uid}-name {uid}-glyphs {uid}-trailing"
    data-chat-row={item.session.id}
    onclick={() => ui.openChat(item.session.id, item.session.projectId)}
    onauxclick={(e) => {
      if (e.button === 1) {
        e.preventDefault();
        openInTab();
      }
    }}
  >
    {#if selected}
      <span
        class="absolute top-[7px] bottom-[7px] -left-[7.5px] w-[2px] rounded-full bg-foreground"
        aria-hidden="true"
      ></span>
    {/if}
    {#each slots.leading as badge (badge.id)}
      <badge.component {item} />
    {/each}
    <StateIcon state={chatState} {background} />
    <span id="{uid}-glyphs" class="contents">
      {#each slots.glyphs as glyph (glyph.id)}
        <glyph.component {item} />
      {/each}
    </span>
    <span class="min-w-0 flex-1 truncate" aria-hidden="true">{item.session.title}</span>
    <span id="{uid}-trailing" class="contents">
      {#each slots.trailing as badge (badge.id)}
        <badge.component {item} />
      {/each}
    </span>
    <span id="{uid}-name" class="sr-only">{name}</span>
  </button>

  {#if sessions.available}
    <div
      class={cn(
        'absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within/chat:opacity-100 group-hover/chat:opacity-100',
        menuOpen && 'opacity-100',
      )}
      data-chat-row-actions
    >
      <IconButton
        size="icon-xs"
        label={archived ? t('lifecycle.row.unarchive', { title }) : t('lifecycle.row.archive', { title })}
        disabled={busy}
        onclick={() => void chatActions.archive(item.session.id, !archived)}
      >
        {#if archived}<ArchiveRestore />{:else}<Archive />{/if}
      </IconButton>
      <DropdownMenu.Root bind:open={menuOpen}>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} size="icon-xs" label={t('lifecycle.row.actions', { title })}>
              <Ellipsis />
            </IconButton>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" side="right" sideOffset={8} class="w-64">
          <DropdownMenu.Item onSelect={openInTab}>
            <SquareArrowOutUpRight />{t('layout.chatTab.openInTab')}
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <LifecycleMenuItems {actions} onRun={(id) => chatActions.run(id, item.session.id)} />
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  {/if}
</div>
