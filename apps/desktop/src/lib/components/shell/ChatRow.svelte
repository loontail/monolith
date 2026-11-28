<script lang="ts">
  // A chat's tile in the side bar: its status (a spinner while it works, an amber dot for news for
  // the user, a red one when it failed; the slot keeps its width at rest, so the titles line up), its
  // title and, at its end, its account, on every tile. Only a chat that needs the user, or stopped,
  // says why on a second line; answering is the chat's own, the line is words only. A fork stands
  // right under the chat it continues, the fork's sign before its title. In the Inbox its project's
  // square stands before the account, and a new result names the project on the second line. Under
  // the pointer ⋯, its menu (Pin is there), comes before the account (over the project's square);
  // the list's right click opens the same menu, F2 renames the chat in its header. A click opens the
  // chat to write in, as Search does: its composer, or the card in its place (in the Inbox the card it
  // waits with), takes the keys. An archived chat's tile is quieter.
  import { longAge } from '$lib/age';
  import { askText } from '$lib/agents/words';
  import { waitingCard } from '$lib/attention/inbox';
  import { markName } from '$lib/attention/marks';
  import { accountLetter } from '$lib/accounts/names';
  import { lastActivity, rowState } from '$lib/chats';
  import {
    AccountAvatar,
    IconButton,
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
  import { handInto } from './focus';
  import { chatTitle } from './registry';
  import { TILE_STATUS, type SideRow } from './side';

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
  let name = $derived(row.mark ? t(markName(row.mark, item)) : undefined);
  let archived = $derived(item.session.archived);
  /** In the Inbox: the project it is in, drawn at its end. */
  let project = $derived(row.inbox ? app.project(item.session.projectId) : undefined);
  let look = $derived(project ? projectMeta.look(project) : null);
  let projectName = $derived(project ? plainTitle(project.name) : '');

  $effect(minute.follow);

  /** Why it needs the user (what its oldest card asks), or why it stopped; else (Inbox) its project. */
  let reason = $derived.by((): string => {
    if (!row.reason) return '';
    const live = sessions.get(id);
    if (row.mark === 'needsYou') {
      const card = waitingCard(live);
      return askText(card ? sessions.card(card.id)?.request : undefined, t).text;
    }
    if (row.mark !== 'failed') return projectName;
    if (rowState(item) === 'interrupted') return t('mark.interrupted');
    const code = live?.exitCode;
    return code !== null && code !== undefined && code !== 0
      ? t('shell.side.exitCode', { code })
      : t('mark.failed');
  });

  /** The whole title, its project (in the Inbox), its account and when it was used, in full. */
  let tip = $derived(
    [
      title,
      [projectName, item.profileLabel, longAge(lastActivity(item), minute.now)].filter(Boolean).join(' · '),
    ]
      .filter(Boolean)
      .join('\n'),
  );

  let menuOpen = $state(false);
  let hover = $state(false);
  let focused = $state(false);
  /** Its buttons show. */
  let hot = $derived(hover || focused);
  /** Its menu's button is drawn, before the account. */
  let acting = $derived(hot || held || menuOpen);

  function open(): void {
    ui.openChat(id, item.session.projectId);
    // The Inbox opens a waiting chat at the card it waits with.
    const card = row.inbox && row.mark === 'needsYou' ? waitingCard(sessions.get(id)) : null;
    if (card) sessions.requestFocus(card.id);
    // Beside a page the page keeps its tab and the keys.
    else if (layout.active.kind === 'chat') handInto(layout.active.id);
    onopen?.();
  }

  /** F2: the chat's header renames it. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (!sessions.available) return;
    event.preventDefault();
    onopen?.();
    ui.renameChat(id, item.session.projectId);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the pointer only shows its buttons) -->
<div
  class="group/tile relative"
  onpointerenter={() => (hover = true)}
  onpointerleave={() => (hover = false)}
  onfocusin={() => (focused = true)}
  onfocusout={(e) => (focused = e.currentTarget.contains(e.relatedTarget as Node | null))}
  data-chat-tile={id}
>
  <Tip text={tip} lines side="right">
    {#snippet children({ props: tipped })}
      <Pressable
        {...tipped}
        inset
        aria-current={selected ? 'page' : undefined}
        tabindex={stop ? 0 : -1}
        class={cn(
          'flex w-full min-w-0 gap-[7px] rounded-sm pr-2 pl-1 text-left',
          row.reason ? 'h-[46px] items-start pt-[3px]' : 'h-[30px] items-center',
          selected ? 'bg-selected text-fg' : 'text-nav over:bg-hover over:text-fg',
        )}
        onclick={open}
        {onkeydown}
        data-side-row={row.id}
        data-chat-row={id}
        data-chat-fork={fork || undefined}
        data-chat-mark={row.mark ?? undefined}
        data-chat-archived={archived || undefined}
      >
        <!-- Where the side bar's icons stand, as wide at rest: the titles start in one column. -->
        <span class="grid size-6 shrink-0 place-items-center" data-chat-status={status ?? 'none'}>
          {#if status}<StateMark state={status} label={name} />{/if}
        </span>
        <span class="grid min-w-0 flex-1" style:margin-left={lineage > 0 ? `${lineage}px` : undefined}>
          <span class={cn('flex min-w-0 items-center gap-2', row.reason && 'h-6')}>
            {#if fork}
              <span class="-mr-0.5 grid shrink-0 place-items-center text-faint" aria-hidden="true">
                <GitFork size={12} />
              </span>
            {/if}
            <span
              class={cn('min-w-0 flex-1 truncate', strong && 'font-medium text-fg', archived && 'text-faint')}
            >
              {title}
            </span>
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
                row.mark === 'needsYou'
                  ? 'text-attention'
                  : row.mark === 'failed'
                    ? 'text-error'
                    : 'text-faint',
              )}
              data-chat-reason
            >
              {reason}
            </span>
          {/if}
        </span>
      </Pressable>
    {/snippet}
  </Tip>
  <!-- The menu, right before the account: under the pointer, while a key is in the tile, while it is
       open. Drawn only then: a list of many tiles has none of their menus. -->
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
