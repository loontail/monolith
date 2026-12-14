<script lang="ts">
  // A chat's tile in the side bar, one line like every other: its title, where the name of its group
  // starts, so every title stands in one column; after it its status, when it has one (a spinner
  // while it works, an amber dot for news for the user, a red one when it failed or a limit stopped
  // it, which says until when), at the line's end.
  // A chat that needs the user, or stopped, says why in its tooltip, after its title; answering is
  // the chat's own. A fork stands right under the chat it continues, the fork's sign before its
  // title. Under the pointer, with the keys in the tile and while its menu is open, ⋯ (its menu, Pin
  // is there) and the letter of its account stand over the line's end, the account over the status,
  // and the title fades out under them where it reaches them: nothing in the line moves or is cut
  // again (a screen reader reads the account at rest too). The list's right click opens the same
  // menu. F2 or Rename of its menu rename the chat in place: the title
  // itself takes the caret (ChatTitleField), and the tile is no button while it does. The mouse opens
  // the chat as its button goes down (`press-pick.ts`; a touch and the keys on the click), to write
  // in, as Search does: its composer, or the card in its place, takes the keys. An archived chat's
  // tile is quieter.
  import { signOf } from '@monolith/design-system/identity';
  import { tick, untrack } from 'svelte';
  import { askText } from '$lib/agents/words';
  import { waitingCard } from '$lib/attention/inbox';
  import { markText } from '$lib/attention/marks';
  import { accountLetter } from '$lib/accounts/names';
  import { rowState } from '$lib/chats';
  import {
    AccountAvatar,
    CutText,
    FADE_PX,
    fadeUnder,
    IconButton,
    inlinePlace,
    Menu,
    Pressable,
    pressPick,
    StateMark,
    Tip,
  } from '@monolith/design-system';
  import { Ellipsis, GitFork } from '@monolith/design-system/icons';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, layout, sessions, ui } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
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
   * The title's end under the menu's button and the account (from 52 px before the tile's end, the
   * button's 20 px 32 px in), never cut again: it fades out over 16 px before them, 4 px clear of the
   * button. The title ends 16 px before the tile's end, or 32 before a status (its 16 px and gaps).
   * A title that ends before the fade starts (`data-over-clear`) stays as sharp as at rest.
   */
  const FADE =
    'not-data-over-clear:mask-r-from-[calc(100%-56px)] not-data-over-clear:mask-r-to-[calc(100%-40px)]';
  const FADE_BEFORE_STATUS =
    'not-data-over-clear:mask-r-from-[calc(100%-40px)] not-data-over-clear:mask-r-to-[calc(100%-24px)]';
  /** How far before the title's end the menu's button stands, px: 36, or 20 before a status. */
  const MENU_PX = 36;
  const MENU_BEFORE_STATUS_PX = 20;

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
  const box = 'flex h-row w-full min-w-0 items-center rounded-nested ps-row-x pe-row-end text-left';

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
  /** Its menu's button is drawn, before the account over the line's end (not while the title is renamed). */
  let acting = $derived((hot || held || menuOpen) && !renaming);

  // ---- Its menu ----

  /** Its menu was asked for: it is made, and stays while its button shows. */
  let armed = $state(false);
  $effect(() => {
    if (!acting) armed = false;
  });
  /** The menu's button that comes in the place of the one asked takes the focus as it comes. */
  let taking = false;

  /** The keys' click on the menu's button, or a touch's: the menu is made, open. */
  function arm(): void {
    taking = true;
    armed = true;
    menuOpen = true;
  }

  /** The mouse opens it as its button goes down, as every menu's button does; a touch on the click. */
  function armByPress(event: PointerEvent): void {
    if (event.pointerType === 'touch' || event.button !== 0 || event.ctrlKey) return;
    // The button that comes in its place takes the focus, before the menu does, which gives it back
    // there; nothing else moves it.
    event.preventDefault();
    arm();
  }

  /** The menu's own button, as it comes: the focus, where it was asked for. */
  function takes(el: HTMLElement): void {
    if (!taking) return;
    taking = false;
    el.focus({ preventScroll: true });
  }

  /**
   * Whether the title ends before its fade, as the pointer or the keys come to the tile and while its
   * menu is open (`fadeUnder`).
   */
  const fades = fadeUnder(
    (el) => {
      const mark = el.querySelector<HTMLElement>('[data-tile-title]');
      if (!mark) return null;
      const before = status ? MENU_BEFORE_STATUS_PX : MENU_PX;
      return { mark, limit: mark.getBoundingClientRect().right - before - FADE_PX };
    },
    () => held || menuOpen,
  );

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
        <!-- Under the pointer it is not cut again: its end fades under ⋯ and the account. -->
        <CutText
          text={title}
          bind:cut={titleCut}
          class={cn(
            'flex-1',
            strong && 'font-medium text-fg',
            archived && 'text-muted',
            acting && (status ? FADE_BEFORE_STATUS : FADE),
          )}
          data-tile-title
        />
        <!-- Why, unseen on the line (its tooltip shows it): a screen reader reads it with the title,
             unless the status says it already (a limit, a cut turn: their mark's name is why). -->
        {#if reason && reason !== name}<span class="sr-only" data-chat-reason>{reason}</span>{/if}
      {/if}
      <span class="flex shrink-0 items-center gap-2">
        {#if status}
          <!-- The status, in one column at the line's end; under the pointer the account stands over
               it, and it is still read out. -->
          <span class={cn('grid size-4 place-items-center', acting && 'opacity-0')} data-chat-mark-place>
            <StateMark state={status} label={name} />
          </span>
        {/if}
        <!-- No part of the line: it stands over the line's end, at the tile's 8 px end, seen with the
             menu's button (under the pointer, with the keys in the tile, while its menu is open) and
             read out at rest too. At rest it is clipped away, not made clear: a clear letter over a
             working chat's spinner would be drawn in a layer of its own, the tiles under it too. -->
        <span
          class={cn('absolute inset-y-0 right-2 flex items-center', !acting && '[clip-path:inset(50%)]')}
          data-chat-account
        >
          <AccountAvatar
            letter={accountLetter(item.profileLabel)}
            color={item.profileColor}
            {...signOf(accounts.view(item.session.profileId))}
            size={16}
            label={item.profileLabel}
            data-account-avatar={item.session.profileId}
          />
        </span>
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
  {@attach fades}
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
            selected ? 'row-chosen text-fg' : 'text-fg over:bg-hover',
            // The pointer on its menu's button, which stands over the tile and not in it, and the
            // menu open: the tile keeps the plate it has under the pointer.
            !selected && (hover || menuOpen || held) && 'bg-hover',
          )}
          {...pressPick(open)}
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
  <!-- The menu's button, right before the account (8 px before the 16 px account, the tile's 8 px end
       beyond it), over the line's end: under the pointer, while a key is in the tile, while it is
       open; not while the title is renamed. The menu itself is made when it is asked for, by a press
       of the button or its click (the list's right click opens the list's own): a pointer passing
       down a list of many tiles makes none. -->
  {#if acting}
    <span class="absolute top-1/2 right-8 flex -translate-y-1/2" data-chat-actions>
      {#if armed}
        <Menu.Root kind="action" bind:open={menuOpen}>
          <Menu.Trigger>
            {#snippet child({ props: trigger })}
              <IconButton
                {...trigger}
                size="xs"
                icon={Ellipsis}
                label={t('shell.chat.menu')}
                tip={menuOpen ? false : undefined}
                tabindex={-1}
                {@attach takes}
                data-chat-menu
              />
            {/snippet}
          </Menu.Trigger>
          <Menu.Content align="start" side="right" label={t('shell.chat.menu')}>
            <ChatItems
              chat={item}
              pinned={row.pinned}
              fork={row.mark !== 'failed'}
              close={() => (menuOpen = false)}
            />
          </Menu.Content>
        </Menu.Root>
      {:else}
        <IconButton
          size="xs"
          icon={Ellipsis}
          label={t('shell.chat.menu')}
          tabindex={-1}
          aria-haspopup="menu"
          aria-expanded="false"
          onpointerdown={armByPress}
          onclick={arm}
          data-chat-menu
        />
      {/if}
    </span>
  {/if}
</div>
