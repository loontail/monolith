<script lang="ts">
  // A chat tab in the title bar (W3-13 phase B, docs/design/ide-layout.md §3.4): it replaces
  // the chat header row. The state icon and the title (F2 or the menu's Rename edit it in
  // place), the header badges as glyphs, and the chat menu (HEADER_MENU_ITEMS, every item of
  // W2-11, W3-04, W3-08 and later) plus Session details, from the chevron or a right click.
  // The pinned tab follows the sidebar and never closes; a kept chat tab closes. W3-01b: an
  // idle chat whose background work runs on shows the "Background" state (the old header's
  // pill), and its count is a header badge.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Info from '@lucide/svelte/icons/info';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import X from '@lucide/svelte/icons/x';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { showsBackground } from '$lib/activity/aggregates';
  import { rowState } from '$lib/chats';
  import { TitleEdit } from '$lib/chat/titleEdit.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { CHAT_TAB, type TabRef } from '$lib/layout/tabs';
  import { app, layout, sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { Slot } from '$lib/slots';
  import { cn } from '$lib/utils';
  import SessionDetails from '../chat/SessionDetails.svelte';
  import {
    HEADER_BADGES,
    HEADER_MENU_ITEMS,
    type HeaderMenuProps,
    type HeaderProps,
  } from '../chat/header/slots';
  import StateIcon from '../StateIcon.svelte';

  let {
    tab,
    chat,
    session,
    active,
    alone,
    onactivate,
    badges = HEADER_BADGES,
    menuItems = HEADER_MENU_ITEMS,
  }: {
    tab: TabRef;
    /** The chat the tab shows (none: the home composer). */
    chat: SessionListItem | undefined;
    session: LiveSession | undefined;
    badges?: Slot<HeaderProps>;
    menuItems?: Slot<HeaderMenuProps>;
    active: boolean;
    /** The only tab: it may take more width. */
    alone: boolean;
    onactivate: () => void;
  } = $props();
  const t = i18n.t;

  let title = $derived(chat ? (session?.title ?? chat.session.title) : t('layout.chatTab.home'));
  let project = $derived(chat ? app.project(chat.session.projectId) : undefined);
  let chatState = $derived(chat ? rowState(chat, ui.unseen.has(chat.session.id)) : null);
  let background = $derived(
    !!chat && showsBackground(chatState, sessions.activity.backgroundOf(chat.session.id)),
  );
  let pinned = $derived(tab.id === CHAT_TAB);

  let menuOpen = $state(false);
  let detailsOpen = $state(false);
  let element: HTMLElement | undefined = $state();

  const titleEdit = new TitleEdit();
  let input: HTMLInputElement | undefined = $state();

  function rename(): void {
    if (!chat || !sessions.available) return;
    titleEdit.begin(title);
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }

  async function save(): Promise<void> {
    // Esc (or a save already done) ended the edit; the blur of the removed input must not
    // save it (CU-12).
    const next = titleEdit.commit(title);
    if (next !== null && chat) await sessions.rename(chat.session.id, next);
  }

  function oninputkey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      titleEdit.cancel();
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'F2') {
      event.preventDefault();
      rename();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onactivate();
    } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      menuOpen = true;
    }
  }

  function oncontextmenu(event: MouseEvent): void {
    if (!chat) return;
    event.preventDefault();
    menuOpen = true;
  }

  function onauxclick(event: MouseEvent): void {
    if (event.button === 1 && !pinned) {
      event.preventDefault();
      layout.close(tab.id);
    }
  }
</script>

<div
  bind:this={element}
  role="tab"
  tabindex={active ? 0 : -1}
  aria-selected={active}
  title={chat ? t('layout.chatTab.tip', { title, project: project?.name ?? chat.projectPath }) : title}
  class={cn(
    'group/tab flex h-7 shrink items-center gap-1.5 rounded-[5px] pr-1 pl-2 text-[12px] whitespace-nowrap text-muted-foreground outline-none hover:bg-hover hover:text-body focus-visible:ring-1 focus-visible:ring-ring',
    alone ? 'max-w-[280px] min-w-[112px]' : 'max-w-[240px] min-w-[112px]',
    active && 'bg-white/[0.065] text-foreground hover:bg-white/[0.065] hover:text-foreground',
  )}
  data-center-tab="chat"
  data-tab-id={tab.id}
  onclick={onactivate}
  {onkeydown}
  {oncontextmenu}
  {onauxclick}
>
  {#if chatState}
    <StateIcon state={chatState} {background} class="size-3" />
  {:else}
    <SquarePen class="size-3 shrink-0 text-faint" />
  {/if}
  {#if titleEdit.editing}
    <input
      bind:this={input}
      bind:value={titleEdit.draft}
      class="h-5 w-44 min-w-0 rounded-[4px] bg-background px-1 text-[12px] text-foreground ring-1 ring-ring outline-none"
      aria-label={t('layout.chatTab.rename')}
      maxlength={200}
      onkeydown={oninputkey}
      onblur={() => void save()}
      onclick={(e) => e.stopPropagation()}
    />
  {:else}
    <span class="min-w-0 truncate">{title}</span>
  {/if}
  {#if chat}
    {#each badges as badge (badge.id)}
      <badge.component {chat} {session} compact />
    {/each}
    <DropdownMenu.Root bind:open={menuOpen}>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            type="button"
            {...props}
            aria-label={t('layout.chatTab.menu')}
            class={cn(
              'grid size-4 shrink-0 place-items-center rounded-[4px] text-faint hover:bg-hover hover:text-foreground focus-visible:opacity-100',
              !active && !menuOpen && 'opacity-0 group-hover/tab:opacity-100',
            )}
            onclick={(e) => e.stopPropagation()}
          >
            <ChevronDown class="size-3" />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" class="w-64">
        {#each menuItems as item (item.id)}
          <item.component {chat} {session} {rename} />
        {/each}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => (detailsOpen = true)}>
          <Info />{t('layout.chatTab.details')}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <Popover.Root bind:open={detailsOpen}>
      <Popover.Content customAnchor={element} align="start" class="w-80" data-session-popover>
        <SessionDetails {chat} {session} open={detailsOpen} />
      </Popover.Content>
    </Popover.Root>
  {/if}
  {#if !pinned}
    <button
      type="button"
      aria-label={t('layout.tab.closeNamed', { name: title })}
      class={cn(
        'grid size-4 shrink-0 place-items-center rounded-[4px] text-faint hover:bg-hover hover:text-foreground focus-visible:opacity-100',
        !active && 'opacity-0 group-hover/tab:opacity-100',
      )}
      onclick={(e) => {
        e.stopPropagation();
        layout.close(tab.id);
      }}
    >
      <X class="size-3" />
    </button>
  {/if}
</div>
