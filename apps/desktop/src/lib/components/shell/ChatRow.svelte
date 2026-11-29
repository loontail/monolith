<script lang="ts">
  // A chat's tile in the side bar: its status (a spinner while it works, an amber dot for news for
  // the user, a red one when it failed or a limit stopped it, which says until when; at rest there
  // is none and the title starts where the side bar's icons do), its title and, at its end, its
  // account, on every tile. Only a chat that needs the user, or stopped,
  // says why on a second line; answering is the chat's own, the line is words only. A fork stands
  // right under the chat it continues, the fork's sign before its title. In the Inbox its project's
  // square stands before the account, and a new result names the project on the second line. Under
  // the pointer ⋯, its menu (Pin is there), comes before the account (over the project's square);
  // the list's right click opens the same menu. A double click on the tile, F2 or Rename of its menu
  // rename the chat in place: the title itself takes the caret (ChatTitleField), and the tile is no
  // button while it does. A click opens the chat to write in, as Search does: its composer, or the
  // card in its place (in the Inbox the card it waits with), takes the keys. An archived chat's tile
  // is quieter.
  import { tick, untrack } from 'svelte';
  import { askText } from '$lib/agents/words';
  import { waitingCard } from '$lib/attention/inbox';
  import { markText } from '$lib/attention/marks';
  import { accountLetter } from '$lib/accounts/names';
  import { rowState } from '$lib/chats';
  import {
    AccountAvatar,
    IconButton,
    inlinePlace,
    Menu,
    Pressable,
    ProjectMark,
    StateMark,
    Tip,
  } from '$lib/components/ui';
  import { Ellipsis, GitFork } from '$lib/components/ui/icons';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { accounts, app, layout, projectMeta, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatItems from '../chat/ChatItems.svelte';
  import ChatTitleField from '../chat/ChatTitleField.svelte';
  import { handInto } from './focus';
  import { chatTitle } from './registry';
  import { TILE_STATUS, type SideRow } from './side';
  import { side } from './sideState.svelte';

  type ChatRowOf = Extract<SideRow, { kind: 'chat' }>;

  /** Each level of forks past the first goes this much further, px; the list stays readable past two. */
  const STEP_PX = 14;
  const MAX_DEPTH = 2;

  /**
   * `stop`: the list's one tab stop. `held`: its chat's menu is open (the list's right click).
   * `onopen`: after it opened its chat (a list over the window closes).
   */
  let {
    row,
    stop,
    held = false,
    onopen,
  }: { row: ChatRowOf; stop: boolean; held?: boolean; onopen?: () => void } = $props();
  const t = i18n.t;

  let item = $derived(row.chat);
  let id = $derived(item.session.id);
  let title = $derived(chatTitle(item));
  let selected = $derived(layout.chatOnScreen === id);
  let strong = $derived(row.mark === 'needsYou' || row.mark === 'result');
  let fork = $derived(row.depth > 0 || item.session.fork?.kind === 'branch');
  /** How far its title and second line stand in: the statuses stay in one column. */
  let lineage = $derived(STEP_PX * Math.max(0, Math.min(row.depth, MAX_DEPTH) - 1));
  let status = $derived(row.mark ? TILE_STATUS[row.mark] : null);
  let name = $derived(row.mark ? markText(row.mark, item, t, minute.now) : undefined);
  let archived = $derived(item.session.archived);
  /** In the Inbox: the project it is in, drawn at its end. */
  let project = $derived(row.inbox ? app.project(item.session.projectId) : undefined);
  let look = $derived(project ? projectMeta.look(project) : null);
  let projectName = $derived(project ? plainTitle(project.name) : '');

  // A limit's name says until when, by the clock.
  $effect(() => {
    if (item.limitStop) return minute.follow();
  });

  /** Why it needs the user (what its oldest card asks), or why it stopped; else (Inbox) its project. */
  let reason = $derived.by((): string => {
    if (!row.reason) return '';
    const live = sessions.get(id);
    if (row.mark === 'needsYou') {
      const card = waitingCard(live);
      return askText(card ? sessions.card(card.id)?.request : undefined, t).text;
    }
    if (row.mark !== 'failed') return projectName;
    // A cut turn and a limit say what their mark says; a process that failed, its exit code.
    const code = live?.exitCode;
    return rowState(item) === 'error' && code !== null && code !== undefined && code !== 0
      ? t('shell.side.exitCode', { code })
      : (name ?? '');
  });

  /** The whole title, then its project (in the Inbox) and its account. */
  let tip = $derived(
    [title, [projectName, item.profileLabel].filter(Boolean).join(' · ')].filter(Boolean).join('\n'),
  );

  /** The tile's room and lines, as a button and while it is renamed. */
  let box = $derived(
    cn(
      'flex w-full min-w-0 gap-[7px] rounded-sm pr-2 text-left',
      // At rest the title stands where New chat's icon does; a status comes before it.
      status ? 'pl-1' : 'pl-2.5',
      row.reason ? 'h-[46px] items-start pt-[3px]' : 'h-[30px] items-center',
    ),
  );

  let menuOpen = $state(false);
  let hover = $state(false);
  let focused = $state(false);
  /** Its buttons show. */
  let hot = $derived(hover || focused);

  function open(): void {
    ui.openChat(id, item.session.projectId);
    // The Inbox opens a waiting chat at the card it waits with.
    const card = row.inbox && row.mark === 'needsYou' ? waitingCard(sessions.get(id)) : null;
    if (card) sessions.requestFocus(card.id);
    // Beside a page the page keeps its tab and the keys.
    else if (layout.active.kind === 'chat') handInto(layout.active.id);
    onopen?.();
  }

  // ---- Renaming in place ----

  let renaming = $state(false);
  let tile = $state<HTMLElement | null>(null);
  /** Its menu's button is drawn, before the account (not while the title is renamed). */
  let acting = $derived((hot || held || menuOpen) && !renaming);

  function rename(): void {
    if (!sessions.available || renaming) return;
    renaming = true;
  }

  // Asked for by the list's right click.
  $effect(() => {
    if (side.renamingChat === id)
      untrack(() => {
        side.renamingChat = null;
        rename();
      });
  });

  /** The edit ended; after Enter or Esc the tile has the keys again. */
  async function renamed(by: 'keys' | 'leaving'): Promise<void> {
    renaming = false;
    if (by !== 'keys') return;
    await tick();
    tile?.querySelector<HTMLElement>('[data-chat-row]')?.focus();
  }

  /** F2: the title is renamed in place. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    rename();
  }
</script>

<!-- What the tile draws, as a button and while its title is renamed. -->
{#snippet inside()}
  <!-- Only a status takes room: where the side bar's icons stand. -->
  {#if status}
    <span class="grid size-6 shrink-0 place-items-center"><StateMark state={status} label={name} /></span>
  {/if}
  <span
    class="grid min-w-0 flex-1"
    style:margin-left={lineage > 0 ? `${lineage}px` : undefined}
    data-chat-status={status ?? 'none'}
  >
    <span class={cn('flex min-w-0 items-center gap-2', row.reason && 'h-6')}>
      {#if fork}
        <span class="-mr-0.5 grid shrink-0 place-items-center text-faint" aria-hidden="true">
          <GitFork size={12} />
        </span>
      {/if}
      {#if renaming}
        <span class="flex min-w-0 flex-1 font-medium text-fg" {@attach inlinePlace}>
          <ChatTitleField chatId={id} title={sessions.get(id)?.title ?? item.session.title} onend={renamed} />
        </span>
      {:else}
        <span
          class={cn('min-w-0 flex-1 truncate', strong && 'font-medium text-fg', archived && 'text-faint')}
        >
          {title}
        </span>
      {/if}
      <span class="flex shrink-0 items-center gap-1.5">
        {#if look}
          <ProjectMark
            glyph={look.glyph}
            letters={look.letters}
            color={look.color}
            size={16}
            class={cn(acting && 'invisible')}
            data-chat-project={item.session.projectId}
          />
        {:else if acting}
          <!-- The menu's room: the title gives way to it, the account stays. -->
          <span class="w-4" aria-hidden="true"></span>
        {/if}
        <AccountAvatar
          letter={accountLetter(item.profileLabel)}
          color={item.profileColor}
          glyph={accounts.view(item.session.profileId)?.glyph}
          size={16}
          label={item.profileLabel}
          data-account-avatar={item.session.profileId}
        />
      </span>
    </span>
    {#if row.reason}
      <span
        class={cn(
          '-mt-px truncate text-label',
          row.mark === 'needsYou' ? 'text-attention' : row.mark === 'failed' ? 'text-error' : 'text-faint',
        )}
        data-chat-reason
      >
        {reason}
      </span>
    {/if}
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the pointer only shows its buttons) -->
<div
  bind:this={tile}
  class="group/tile relative"
  onpointerenter={() => (hover = true)}
  onpointerleave={() => (hover = false)}
  onfocusin={() => (focused = true)}
  onfocusout={(e) => (focused = e.currentTarget.contains(e.relatedTarget as Node | null))}
  data-chat-tile={id}
>
  {#if renaming}
    <div
      class={cn(box, 'bg-selected text-fg')}
      data-chat-renaming={id}
      data-chat-mark={row.mark ?? undefined}
    >
      {@render inside()}
    </div>
  {:else}
    <Tip text={tip} lines side="right">
      {#snippet children({ props: tipped })}
        <Pressable
          {...tipped}
          inset
          aria-current={selected ? 'page' : undefined}
          tabindex={stop ? 0 : -1}
          class={cn(box, selected ? 'bg-selected text-fg' : 'text-nav over:bg-hover over:text-fg')}
          onclick={open}
          ondblclick={rename}
          {onkeydown}
          data-side-row={row.id}
          data-chat-row={id}
          data-chat-fork={fork || undefined}
          data-chat-mark={row.mark ?? undefined}
          data-chat-archived={archived || undefined}
        >
          {@render inside()}
        </Pressable>
      {/snippet}
    </Tip>
  {/if}
  <!-- The menu, right before the account: under the pointer, while a key is in the tile, while it is
       open. Drawn only then (and not while the title is renamed): a list of many tiles has none of
       their menus. -->
  {#if acting}
    <span class="absolute top-[5px] right-7 flex" data-chat-actions>
      <Menu.Root kind="action" bind:open={menuOpen}>
        <Menu.Trigger>
          {#snippet child({ props: trigger })}
            <IconButton
              {...trigger}
              size="xs"
              icon={Ellipsis}
              label={t('shell.chat.menu')}
              tabindex={-1}
              data-chat-menu
            />
          {/snippet}
        </Menu.Trigger>
        <Menu.Content align="start" side="right" width={200} label={t('shell.chat.menu')}>
          <ChatItems
            chat={item}
            pinned={row.pinned}
            fork={row.mark !== 'failed'}
            close={() => (menuOpen = false)}
          />
        </Menu.Content>
      </Menu.Root>
    </span>
  {/if}
</div>
