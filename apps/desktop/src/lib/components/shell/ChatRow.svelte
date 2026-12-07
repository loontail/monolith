<script lang="ts">
  // A chat's tile in the side bar, one line like every other: its title, where the name of its group
  // starts, so every title stands in one column; after it its status, when it has one (a spinner
  // while it works, an amber dot for news for the user, a red one when it failed or a limit stopped
  // it, which says until when), at the line's end; the letter of its account comes after it under the
  // pointer, with the keys in the tile and while its menu is open, and takes no room at rest (a
  // screen reader still reads it).
  // A chat that needs the user, or stopped, says why in its tooltip, after its title; answering is
  // the chat's own. A fork stands right under the chat it continues, the fork's sign before its
  // title. Under the pointer ⋯, its menu (Pin is there), stands before the account, over the status,
  // which comes back once the pointer leaves; the list's right click opens the same menu. A double click on the tile, F2 or
  // Rename of its menu rename the chat in place: the title itself takes the caret (ChatTitleField),
  // and the tile is no button while it does. The mouse opens the chat as its button goes down
  // (`press-pick.ts`; a touch and the keys on the click), to write in, as Search does: its composer,
  // or the card in its place, takes the keys. An archived chat's tile is quieter.
  import { signOf } from '$lib/identity';
  import { tick, untrack } from 'svelte';
  import { askText } from '$lib/agents/words';
  import { waitingCard } from '$lib/attention/inbox';
  import { markText } from '$lib/attention/marks';
  import { accountLetter } from '$lib/accounts/names';
  import { rowState } from '$lib/chats';
  import {
    AccountAvatar,
    CutText,
    IconButton,
    inlinePlace,
    Menu,
    Pressable,
    pressPick,
    StateMark,
    Tip,
  } from '$lib/components/ui';
  import { Ellipsis, GitFork } from '$lib/components/ui/icons';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, layout, sessions, ui } from '$lib/stores';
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
  /** How far the title and second line of a fork's fork stand in. */
  let lineage = $derived(STEP_PX * Math.max(0, Math.min(row.depth, MAX_DEPTH) - 1));
  let status = $derived(row.mark ? TILE_STATUS[row.mark] : null);
  let name = $derived(row.mark ? markText(row.mark, item, t, minute.now) : undefined);
  let archived = $derived(item.session.archived);

  // A limit's name says until when, by the clock.
  $effect(() => {
    if (item.limitStop) return minute.follow();
  });

  /** Why it needs the user (what its oldest card asks), or why it stopped. */
  let reason = $derived.by((): string => {
    if (!row.reason) return '';
    const live = sessions.get(id);
    if (row.mark === 'needsYou') {
      const card = waitingCard(live);
      return askText(card ? sessions.card(card.id)?.request : undefined, t).text;
    }
    if (row.mark !== 'failed') return '';
    // A cut turn and a limit say what their mark says; a process that failed, its exit code.
    const code = live?.exitCode;
    return rowState(item) === 'error' && code !== null && code !== undefined && code !== 0
      ? t('shell.side.exitCode', { code })
      : (name ?? '');
  });

  /** The title shows less than it says. */
  let titleCut = $state(false);
  /**
   * What the tile does not show: its title whole where it is cut, or with why it needs the user or
   * stopped after it, then its account by name.
   */
  let tip = $derived(
    [reason ? `${title} — ${reason}` : titleCut ? title : '', item.profileLabel].filter(Boolean).join('\n'),
  );

  /**
   * The tile's room, as a button and while it is renamed: the title where the name of its group starts
   * (18 px into the side bar); 8 px into the pane, its corners the pane's less those 8.
   */
  const box = 'flex h-[30px] w-full min-w-0 items-center rounded-nested pr-2 pl-2.5 text-left';

  let menuOpen = $state(false);
  let hover = $state(false);
  let focused = $state(false);
  /** Its buttons show. */
  let hot = $derived(hover || focused);

  function open(): void {
    ui.openChat(id, item.session.projectId);
    // Beside a page the page keeps its tab and the keys.
    if (layout.active.kind === 'chat') handInto(layout.active.id);
    onopen?.();
  }

  // ---- Renaming in place ----

  let renaming = $state(false);
  let tile = $state<HTMLElement | null>(null);
  /** Its menu's button is drawn, over the status before the account (not while the title is renamed). */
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

  /** The focus the tile takes back after a rename: it does not draw the menu's button. */
  let returning = false;

  /** The edit ended; after Enter or Esc the tile has the keys again. */
  async function renamed(by: 'keys' | 'leaving'): Promise<void> {
    renaming = false;
    if (by !== 'keys') return;
    await tick();
    focused = false;
    returning = true;
    tile?.querySelector<HTMLElement>('[data-chat-row]')?.focus();
    returning = false;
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
  <span
    class="grid min-w-0 flex-1"
    style:margin-left={lineage > 0 ? `${lineage}px` : undefined}
    data-chat-status={status ?? 'none'}
  >
    <span class="flex min-w-0 items-center gap-2">
      {#if fork}
        <span class="-mr-0.5 grid shrink-0 place-items-center text-faint" aria-hidden="true">
          <GitFork size={12} />
        </span>
      {/if}
      {#if renaming}
        <!-- The title's own weight: the field is drawn as the title was. -->
        <span class={cn('flex min-w-0 flex-1 text-fg', strong && 'font-medium')} {@attach inlinePlace}>
          <ChatTitleField chatId={id} title={sessions.get(id)?.title ?? item.session.title} onend={renamed} />
        </span>
      {:else}
        <CutText
          text={title}
          bind:cut={titleCut}
          class={cn('flex-1', strong && 'font-medium text-fg', archived && 'text-faint')}
          data-tile-title
        />
        <!-- Why, unseen on the line (its tooltip shows it): a screen reader reads it with the title,
             unless the status says it already (a limit, a cut turn: their mark's name is why). -->
        {#if reason && reason !== name}<span class="sr-only" data-chat-reason>{reason}</span>{/if}
      {/if}
      <span class="flex shrink-0 items-center gap-2">
        {#if status || acting}
          <!-- The status, in one column before the accounts; under the pointer the menu's button
               stands over it (the title gives way to it where there is none), and it is still
               read out. -->
          <span class={cn('grid size-4 place-items-center', acting && 'opacity-0')} data-chat-mark-place>
            {#if status}<StateMark state={status} label={name} />{/if}
          </span>
        {/if}
        <!-- At rest it takes no room (the status ends the line) and is only read out; it comes, and
             takes its room, with the menu's button: under the pointer, with the keys in the tile,
             while its menu is open. -->
        <AccountAvatar
          letter={accountLetter(item.profileLabel)}
          color={item.profileColor}
          {...signOf(accounts.view(item.session.profileId))}
          size={16}
          label={item.profileLabel}
          class={cn(!acting && 'tucked')}
          data-account-avatar={item.session.profileId}
        />
      </span>
    </span>
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the pointer only shows its buttons) -->
<div
  bind:this={tile}
  class="group/tile relative"
  onpointerenter={() => (hover = true)}
  onpointerleave={() => (hover = false)}
  onfocusin={() => (focused = !returning)}
  onfocusout={(e) => (focused = e.currentTarget.contains(e.relatedTarget as Node | null))}
  data-chat-tile={id}
>
  {#if renaming}
    <div class={cn(box, 'row-chosen text-fg')} data-chat-renaming={id} data-chat-mark={row.mark ?? undefined}>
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
          class={cn(
            box,
            'row-press',
            selected ? 'row-chosen text-fg' : 'text-nav over:bg-hover over:text-fg',
          )}
          {...pressPick(open)}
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
  <!-- The menu, right before the account, centred over the status (8 px before the 16 px account, the
       tile's 8 px end beyond it): under the pointer, while a key is in the tile, while it is open.
       Drawn only then (and not while the title is renamed): a list of many tiles has none of their
       menus. -->
  {#if acting}
    <span class="absolute top-[5px] right-[30px] flex" data-chat-actions>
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
