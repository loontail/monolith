<script lang="ts">
  // The Inbox: what needs the user and what works, over
  // every chat. "Needs you": one row per chat that waits, the longest wait first, saying what it
  // asks; a click opens the chat at its card (nothing is answered here). "Running": one
  // row per chat whose mark is working, in the side bar's order, with its tokens and the agents that
  // work for it; a click opens the chat, or the chat with that agent in the Agents panel. Every chat's
  // row ends with its account, whose letter shows under the pointer or the keys over the row's end,
  // where what stands gives way (its tokens unseen, its words fading out before it where they reach
  // it); at rest it takes no room and is clipped away, still read out. "Stop all"
  // asks first and ends every listed turn and agent; background commands and schedules run on. Both
  // groups always show. Then, while they have chats, "Stopped" (failed, cut, stopped at a limit: what
  // stopped it, and the project) and "Finished, not read" (an answer the user has not opened yet),
  // the most recent first; a click opens the chat. The side bar's Inbox row opens this page. Rows are
  // buttons: Up and Down move between them, Enter opens one; the mouse opens one as its button goes
  // down (`press-pick.ts`), a touch on the click.
  import { signOf } from '@monolith/design-system/identity';
  import { tick } from 'svelte';
  import { agentTitle, askText, type AskLine } from '$lib/agents/words';
  import {
    endedChats,
    needRows,
    runRows,
    stopTargets,
    type NeedRow,
    type StopTarget,
  } from '$lib/attention/inbox';
  import { chatMark, markText } from '$lib/attention/marks';
  import { minute } from '$lib/git/minute.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accountLetter } from '$lib/accounts/names';
  import { visibleText } from '@monolith/design-system/visibleText';
  import {
    AccountAvatar,
    Button,
    CardList,
    EmptyState,
    ErrorState,
    FADE_PX,
    fadeUnder,
    ItemRow,
    KidList,
    KidRow,
    LoadingState,
    PageBody,
    pressPick,
    Tip,
  } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionId } from '$lib/runtime/types';
  import { plainTitle } from '$lib/layout/title';
  import { accounts, app, sessions, ui } from '$lib/stores';
  import type { StopResult } from '$lib/stores/activity.svelte';
  import { kTokens } from '$lib/usage/tokens';
  import StopAllDialog, { type StopRow } from '../agents/StopAllDialog.svelte';
  import VisibleText from '../cards/VisibleText.svelte';
  import { chatTitle, type TabViewProps } from '../shell/registry';
  import { readAgain } from '../shell/start';

  let { visible }: TabViewProps = $props();
  const t = i18n.t;

  /**
   * A row's words under its account's letter, while it shows over the row's end (under the pointer,
   * with the keys on the row): they fade out before it, `--over` from their end (the letter's 20 px
   * where they reach the row's end), unless they end before the fade starts (`data-over-clear`, as
   * the pointer or the keys come to the row): then they stay as sharp as at rest.
   */
  const WORDS_UNDER =
    '[--over:20px] hover:[&_[data-item-text]:not([data-over-clear])]:fade-under focus-visible:[&_[data-item-text]:not([data-over-clear])]:fade-under';
  /** A row's tokens under the letter, at the row's end: unseen while it shows. */
  const VALUE_UNDER = 'hover:[&_[data-value]]:opacity-0 focus-visible:[&_[data-value]]:opacity-0';
  /**
   * A working chat's row: its tokens give way to the letter; without tokens yet the words end 10 px
   * before the row's end (the gap to the empty value), under the letter.
   */
  const runUnder = (value: string): string =>
    value
      ? VALUE_UNDER
      : '[--over:10px] hover:[&_[data-item-text]:not([data-over-clear])]:fade-under focus-visible:[&_[data-item-text]:not([data-over-clear])]:fade-under';
  /** Whether a row's words end before their fade under the letter (`fadeUnder`). */
  const fades = fadeUnder((row) => {
    const mark = row.querySelector<HTMLElement>('[data-item-text]');
    const over = row.querySelector('[data-inbox-account]');
    if (!mark || !over) return null;
    return { mark, limit: over.getBoundingClientRect().left - FADE_PX, over };
  });

  /** The lists are read: what they say is so. */
  let read = $derived(app.loaded && app.chatsRead);
  /** What both groups show: their rows, or that the chats are read, or that they did not load. */
  let phase = $derived(read ? 'read' : !app.loaded || app.loading ? 'loading' : 'failed');
  let waiting = $derived(visible && read ? needRows(app.sessions, (id) => sessions.get(id)) : []);
  let running = $derived(
    visible && read ? runRows(app.sessions, app.projects, (id) => sessions.get(id)) : [],
  );
  let ended = $derived(
    visible && read
      ? endedChats(app.sessions, (c) => chatMark(c, sessions.get(c.session.id), ui.unseen.has(c.session.id)))
      : { stopped: [], unread: [] },
  );
  $effect(() => {
    if (ended.stopped.some((c) => c.limitStop)) return minute.follow();
  });
  /** Where a chat is: its project's name. */
  const placeOf = (chat: SessionListItem) => plainTitle(app.project(chat.session.projectId)?.name ?? '');

  /** Its turn runs and no interrupt or Stop of it is on its way. */
  const turnRuns = (id: SessionId) => {
    const session = sessions.get(id);
    return !!session?.working && session.pending !== 'interrupt' && session.pending !== 'stop';
  };
  /** Something of what runs can be stopped from here. */
  let stoppable = $derived(
    stopTargets(running, turnRuns).some((target) => target.turn || target.agents.length > 0),
  );

  /** What a waiting chat asks, once its card is read. */
  function asks(row: NeedRow): AskLine {
    const request = row.requestId ? sessions.card(row.requestId)?.request : undefined;
    return askText(request, t);
  }

  function openWaiting(row: NeedRow): void {
    ui.openChat(row.chat.session.id, row.chat.session.projectId);
    if (row.requestId) sessions.requestFocus(row.requestId);
  }

  // ---- "Stop all" ----

  let asking = $state(false);
  /** What the question lists: the targets as they were when it opened. */
  let asked = $state.raw<StopTarget[]>([]);

  function ask(): void {
    asked = stopTargets(running, turnRuns);
    asking = true;
  }

  /** The question's rows: each chat whose turn stops, and each agent, with their project. */
  let rows = $derived(
    asked.flatMap((target): StopRow[] => {
      const chat = app.chat(target.chatId);
      const place = plainTitle(app.project(chat?.session.projectId ?? '')?.name ?? '');
      const turn: StopRow[] = target.turn
        ? [{ key: target.chatId, mark: 'working', title: chatTitle(chat), place }]
        : [];
      return [
        ...turn,
        ...target.agents.map((node) => ({
          key: `${target.chatId}:${node.key}`,
          mark: 'working' as const,
          title: agentTitle(node, t),
          place,
        })),
      ];
    }),
  );

  /** Reasons this window gives itself, in the words of the question. */
  const REASONS: Readonly<Record<string, MessageKey>> = {
    busy: 'inbox.stopAll.busy',
    notAttached: 'inbox.stopAll.gone',
  };

  async function stop(): Promise<StopResult> {
    const result = await sessions.stopAllRunning(
      asked.map(({ chatId, turn, taskIds }) => ({ chatId, turn, taskIds })),
    );
    const code = result.error?.code;
    const own = code ? REASONS[code] : undefined;
    return own && result.error ? { ...result, error: { ...result.error, message: t(own) } } : result;
  }

  // ---- Keys and the focus ----

  const ROWS = '[data-inbox-row], [data-inbox-run], [data-inbox-agent], [data-inbox-chat]';
  let root: HTMLElement | undefined = $state();

  const rowsNow = (): HTMLElement[] => [...(root?.querySelectorAll<HTMLElement>(ROWS) ?? [])];

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = rowsNow();
    const at = all.findIndex((row) => row === document.activeElement);
    if (at < 0) return;
    const next = all[event.key === 'ArrowDown' ? Math.min(all.length - 1, at + 1) : Math.max(0, at - 1)];
    event.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  }

  /** The row at `at`, or the last one; for what was no row (Stop all), the first chat that works. */
  function focusRow(at: number): void {
    const all = rowsNow();
    const row =
      at < 0
        ? (root?.querySelector<HTMLElement>('[data-inbox-run]') ?? all[0])
        : all.at(Math.min(at, all.length - 1));
    row?.focus({ preventScroll: true });
  }

  /**
   * What stands for the rows took the place of what had the focus (Try again, the chats are read,
   * they did not load again): the first row, else Try again, else what the first group says.
   */
  function focusState(): void {
    const target =
      rowsNow()[0] ??
      root?.querySelector<HTMLElement>('[data-inbox-state] button') ??
      root?.querySelector<HTMLElement>('[data-inbox-state]');
    target?.focus({ preventScroll: true });
  }

  // A row, Stop all or Try again that has the focus may go: a card answered in its chat, a turn that
  // ends, all of it stopping, the chats read again. The focus stays in the Inbox, on what takes its
  // place. A row that only moves (its chat waits longer now) loses it too, and gets it back. Before
  // the DOM changes, while what goes still has it.
  $effect.pre(() => {
    void [waiting, running, stoppable, phase, ended];
    const had = document.activeElement;
    if (!(had instanceof HTMLElement) || !root?.contains(had)) return;
    const at = rowsNow().indexOf(had);
    const row = at >= 0 || had.hasAttribute('data-inbox-stop-all');
    void tick().then(() => {
      const now = document.activeElement;
      if (now !== null && now !== document.body) return;
      if (had.isConnected && root?.contains(had)) had.focus({ preventScroll: true });
      else if (row) focusRow(at);
      else focusState();
    });
  });

  /** "Stop all" is gone once all it asked about stops: the focus goes to the first chat that works. */
  function focusBack(): boolean {
    if (root?.querySelector('[data-inbox-stop-all]')) return true;
    focusRow(-1);
    return false;
  }
</script>

<!-- Why a group has no rows yet. Said once: the second group's row is no live region. The first
     group's row can hold the focus that its Try again had. -->
{#snippet unread(first: boolean)}
  {#if phase === 'loading'}
    <LoadingState
      scale="row"
      live={first}
      class={first ? 'focus-inset' : undefined}
      tabindex={first ? -1 : undefined}
      data-inbox-state={first ? '' : undefined}
    />
  {:else}
    <ErrorState
      scale="row"
      live={first}
      text={t('inbox.failed')}
      actions={first ? [{ label: t('ui.tryAgain'), onclick: () => void readAgain() }] : []}
      data-inbox-state={first ? '' : undefined}
    />
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of its rows) -->
<div class="flex h-full min-h-0 flex-col surface-ground" bind:this={root} {onkeydown} data-inbox>
  <PageBody width={720}>
    <!-- On whole pixels: what stands under it too. -->
    <h1 class="flex min-h-control-sm items-center text-page text-fg">{t('shell.tab.inbox')}</h1>

    <CardList
      density="page"
      label={t('inbox.needsYou')}
      busy={app.loading && read}
      data-inbox-group="needsYou"
    >
      {#if !read}
        {@render unread(true)}
      {:else}
        {#each waiting as row (row.chat.session.id)}
          {@const line = asks(row)}
          <ItemRow
            mark="needsYou"
            detail={chatTitle(row.chat)}
            {...pressPick(() => openWaiting(row))}
            class="group/inbox {WORDS_UNDER}"
            data-inbox-row={row.chat.session.id}
            {@attach fades}
          >
            {#snippet title()}<Tip text={line.full === line.text ? '' : visibleText(line.full)} lines>
                {#snippet children({ props })}<span {...props}>
                    <VisibleText text={line.text} />
                  </span>{/snippet}
              </Tip>{/snippet}
            {#snippet trailing()}{@render account(row.chat)}{/snippet}
          </ItemRow>
        {:else}
          <EmptyState
            scale="row"
            text={t('inbox.empty')}
            class="focus-inset"
            tabindex={-1}
            data-inbox-state
          />
        {/each}
      {/if}
    </CardList>

    <CardList density="page" label={t('inbox.running')} data-inbox-group="running">
      {#snippet action()}
        {#if read && running.length > 0 && stoppable}
          <Button variant="ghost" size="sm" onclick={ask} data-inbox-stop-all>{t('agents.stopAll')}</Button>
        {/if}
      {/snippet}
      {#if !read}
        {@render unread(false)}
      {:else}
        {#each running as row (row.chat.session.id)}
          {@const chatId = row.chat.session.id}
          {@const tokens = kTokens(row.tokens)}
          <ItemRow
            mark="working"
            title={chatTitle(row.chat)}
            detail={plainTitle(row.project)}
            value={tokens}
            hasKids={row.agents.length > 0}
            {...pressPick(() => ui.openChat(chatId, row.chat.session.projectId))}
            class="group/inbox {runUnder(tokens)}"
            data-inbox-run={chatId}
            {@attach !tokens && fades}
          >
            {#snippet trailing()}{@render account(row.chat)}{/snippet}
          </ItemRow>
          {#if row.agents.length > 0}
            <KidList>
              {#each row.agents as node, i (node.key)}
                <KidRow
                  mark="working"
                  title={agentTitle(node, t)}
                  value={node.stopping ? t('agents.now.stopping') : kTokens(node.tokens)}
                  last={i === row.agents.length - 1}
                  {...pressPick(() => ui.openAgents(chatId, [node.key]))}
                  data-inbox-agent={node.key}
                />
              {/each}
            </KidList>
          {/if}
        {:else}
          <EmptyState scale="row" text={t('inbox.nothingRuns')} />
        {/each}
      {/if}
    </CardList>

    {#if ended.stopped.length > 0}
      <CardList density="page" label={t('inbox.stopped')} data-inbox-group="stopped">
        {#each ended.stopped as chat (chat.session.id)}
          {@render endedRow(chat, 'failed', [markText('failed', chat, t, minute.now), placeOf(chat)])}
        {/each}
      </CardList>
    {/if}

    {#if ended.unread.length > 0}
      <CardList density="page" label={t('inbox.unread')} data-inbox-group="unread">
        {#each ended.unread as chat (chat.session.id)}
          {@render endedRow(chat, 'done', [placeOf(chat)])}
        {/each}
      </CardList>
    {/if}
  </PageBody>
</div>

<!-- A chat's account at its row's end: its letter shows under the pointer and while the keys' focus is
     on the row, over the row's end, no part of its line (what stands there gives way: the row's
     `WORDS_UNDER`, `runUnder`), so nothing in the row moves or is cut again as the pointer comes. At
     rest it is clipped away whole, never only made clear (which would draw it in a layer of its own
     over one under it), and it is read out. -->
{#snippet account(chat: SessionListItem)}
  <span
    class="absolute inset-y-0 right-(--row-side) flex items-center [clip-path:inset(50%)] group-hover/inbox:[clip-path:none] group-focus-visible/inbox:[clip-path:none]"
    data-inbox-account
  >
    <AccountAvatar
      letter={accountLetter(chat.profileLabel)}
      color={chat.profileColor}
      {...signOf(accounts.view(chat.session.profileId))}
      size={20}
      label={chat.profileLabel}
    />
  </span>
{/snippet}

<!-- A chat that stopped or finished: its title, why it stopped and where it is; its account. -->
{#snippet endedRow(chat: SessionListItem, mark: 'failed' | 'done', lines: readonly string[])}
  <ItemRow
    {mark}
    title={chatTitle(chat)}
    detail={lines.filter(Boolean).join(' · ')}
    {...pressPick(() => ui.openChat(chat.session.id, chat.session.projectId))}
    class="group/inbox {WORDS_UNDER}"
    data-inbox-chat={chat.session.id}
    {@attach fades}
  >
    {#snippet trailing()}{@render account(chat)}{/snippet}
  </ItemRow>
{/snippet}

<StopAllDialog
  open={asking}
  title={t('inbox.stopAll.title')}
  {rows}
  onstop={stop}
  onclose={() => (asking = false)}
  {focusBack}
/>
