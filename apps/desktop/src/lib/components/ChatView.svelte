<script lang="ts">
  // The chat (docs/design/chat-structured.md 5): the conversation in a centred column
  // (windowed for long chats) and the composer pinned at the bottom with the activity line
  // above it (W3-01a: what the turn does, background work; W3-01c: its checklist chip
  // replaced the sticky todo list). Its title, state and menu live in its tab in the title
  // bar, and the side panel in the window's context panel (W3-13 phase B). There is no
  // terminal. Every action here is a click or a key of the user; nothing is sent, resumed or
  // answered on its own. A branch (W3-12) shows its parents' history above dividers,
  // read-only and by reference, before its own messages.
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import GitFork from '@lucide/svelte/icons/git-fork';
  import Clock from '@lucide/svelte/icons/clock';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import X from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { branchPoint, lineageRows, provisionalLink } from '$lib/chat/lineage';
  import { chatRows } from '$lib/chat/timeline.svelte';
  import { estimateRow, foldsIntoRow, queuedRows, spacePx, tailRow, type ListRow } from '$lib/chat/view';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, app, chatActions, lineage, links, sessions, ui } from '$lib/stores';
  import { createResolver, touchedPaths } from '$lib/workspace/links';
  import { fileUrl, workspace } from '$lib/workspace';
  import { openResolved } from '$lib/workspace/open';
  import { viewerOf } from '$lib/workspace/preview';
  import { setMarkdownImages } from './markdown/images';
  import { setChatPaths } from './chat/paths';
  import { PathMenuState } from './chat/pathMenuState.svelte';
  import ActivityLine from './activity/ActivityLine.svelte';
  import KeptNote from './activity/KeptNote.svelte';
  import LineageDivider from './chat/LineageDivider.svelte';
  import ChatComposer from './chat/ChatComposer.svelte';
  import ChatRowView from './chat/rows/ChatRowView.svelte';
  import { provideRowSources } from './chat/rows/sources';
  import StopConfirm from './chat/StopConfirm.svelte';
  import TailRow from './chat/rows/TailRow.svelte';
  import UserBubble from './chat/rows/UserBubble.svelte';
  import QueuedActions from './chat/lifecycle/QueuedActions.svelte';
  import VirtualList from './chat/VirtualList.svelte';

  // 'visible': its tab is the one on screen (a hidden chat tab stays mounted, W3-13).
  let { chat, visible = true }: { chat: SessionListItem; visible?: boolean } = $props();
  const t = i18n.t;

  let id = $derived(chat.session.id);
  // Stored terminal (PTY) chats cannot continue on the structured transport.
  let readOnly = $derived(chat.session.transport === 'pty');
  let live = $derived(sessions.get(id));
  // The rows' source chips read this chat's servers and breakdown (W3-02c).
  provideRowSources(() => live);
  let project = $derived(app.project(chat.session.projectId));
  let cwd = $derived(live?.init?.cwd ?? project?.path ?? null);

  // Paths in this chat open as tabs (docs/design/ide-layout.md §7): resolved by the core in
  // the chat's roots, else the one file the chat touched that ends with the path. W3-06b:
  // the rows on screen resolve together (one batch per tick), a file opens in the tab its
  // kind wants (a viewer, or the source at a line), a right click opens the path menu, and
  // a Markdown image inside the roots loads through `monolith-fs`.
  const resolver = createResolver(workspace, { kind: 'chat', id: untrack(() => chat.session.id) }, () => {
    const timeline = live?.timeline;
    const tools = timeline ? [...timeline.edits, ...timeline.items.filter((i) => 'toolKind' in i)] : [];
    return touchedPaths(tools.map((tool) => ('input' in tool ? tool.input : null)));
  });
  const pathMenu = new PathMenuState();
  setChatPaths({
    chatId: untrack(() => chat.session.id),
    resolve: (path) => resolver.resolve(path),
    peek: (path) => resolver.peek(path),
    open: (resolved, line, options) => openResolved(resolved, line, options),
    menu: (event, item) => pathMenu.show(event, item),
  });
  setMarkdownImages({
    resolve: async (href) => {
      const resolved = await resolver.resolve(href);
      const viewer = resolved && !resolved.isDir ? viewerOf(resolved.target.path, resolved.stat) : null;
      return resolved && (viewer === 'image' || viewer === 'svg')
        ? fileUrl(resolved.root, resolved.target.path)
        : null;
    },
  });

  // Showing a chat attaches its events (stored ones replay first). Reads only.
  $effect(() => {
    void sessions.open(id);
  });

  let items = $derived(live?.timeline.items ?? []);

  // W3-12: a branch reads its parents' history up to each fork point (a read, once per fork
  // point the list knows).
  let fork = $derived(chat.session.fork ?? null);
  $effect(() => {
    if (fork && sessions.available) void lineage.load(id, `:${fork.forkPointSeq}`);
  });
  let parents = $derived.by(() => {
    if (!fork) return [];
    const view = lineage.get(id);
    const sections =
      view && !view.loading && view.sections.length > 0
        ? view.sections
        : [
            {
              link: provisionalLink(fork),
              items: [],
              loading: view?.loading ?? true,
              error: view?.error?.message ?? null,
            },
          ];
    return lineageRows(sections);
  });
  // Branch from here: the chat's latest message, once nothing runs or waits after it.
  let branchFrom = $derived(
    live
      ? branchPoint(items, {
          readOnly,
          working: live.working || live.sending,
          turnOpen: live.timeline.turnOpen,
          queued: live.timeline.queued.length,
        })
      : null,
  );
  let rows = $derived.by((): ListRow[] => {
    if (!live) return [...parents, ...chatRows(items)];
    const timeline = live.timeline;
    const base: ListRow[] = chatRows(items, (item) =>
      foldsIntoRow(
        item,
        (id) => sessions.card(id),
        (key) => timeline.get(key),
      ),
    );
    const tail = tailRow({
      state: live.state,
      running: live.running,
      refused: live.refusal !== null,
      turnOpen: live.timeline.turnOpen,
      last: items.at(-1),
      empty: items.length === 0 && parents.length === 0,
      readOnly,
      attachFailed: live.attachError !== null,
    });
    const withTail = [...parents, ...base, ...(tail ? [tail] : [])];
    // Messages that wait for the running turn come last (CU-06).
    const queued = live.timeline.queued;
    return queued.length > 0 ? [...withTail, ...queuedRows(queued, withTail.length > 0)] : withTail;
  });

  let list: { scrollToKey(key: string): boolean; scrollToBottom(): void } | undefined = $state();
  let atEnd = $state(true);
  let waiting = $derived(live?.openCards ?? []);
  // The polite live region (CU-22): a live finished turn or a new card, never a replay.
  let announcement = $derived(live?.parts.activity.announcement ?? null);

  // The Inbox asked for a card of this chat: bring its row into view (the card focuses).
  $effect(() => {
    const request = sessions.focusRequest;
    if (!request || !list || !live?.cards.some((c) => c.request.id === request)) return;
    list.scrollToKey(`card:${request}`);
  });

  // "Show in chat" on an Activity row: the row of its call, or of the block it runs in, or
  // the group that holds it (a view change only). The request is used once, so new rows
  // never pull the view back to it.
  $effect(() => {
    const activity = live?.parts.activity;
    const reveal = activity?.reveal;
    if (!activity || !reveal || !list || !live) return;
    activity.reveal = null;
    let key = reveal.key;
    for (let item = live.timeline.get(key); item && 'parent' in item && item.parent;) {
      key = item.parent;
      item = live.timeline.get(key);
    }
    const shown = untrack(() => rows);
    const row = shown.find(
      (r) => r.key === key || (r.kind === 'group' && r.tools.some((tool) => tool.key === key)),
    );
    if (row) list.scrollToKey(row.key);
  });

  function jumpToCard(): void {
    const first = waiting[0];
    if (!first) return;
    sessions.requestFocus(first.request.id);
  }

  function signIn(): void {
    const view = accounts.view(chat.session.profileId);
    if (view && accounts.canAdd) accounts.signInAgain(view);
    else ui.openSettings('accounts');
  }

  // Esc interrupts a running turn when focus is outside the composer (which handles it).
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    // Only the chat on screen, and never from the panels beside it (W3-13: a file tab's Esc
    // must not stop a hidden chat).
    if (!visible) return;
    if (!live?.working || ui.paletteOpen || ui.settingsOpen || accounts.flow.open || sessions.trust) return;
    if (links.pending || links.problem) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest('[role="dialog"], [role="menu"], [role="alertdialog"], input, textarea, [data-own-esc]')
    )
      return;
    event.preventDefault();
    void sessions.interrupt(id);
  }
</script>

<svelte:window {onkeydown} />

<div class="flex h-full min-h-0">
  <section
    class="@container/chat flex min-w-0 flex-1 flex-col"
    aria-label={live?.title ?? chat.session.title}
  >
    <div class="relative min-h-0 flex-1">
      <VirtualList
        bind:this={list}
        {rows}
        estimate={estimateRow}
        label={t('chat.list')}
        class="h-full pt-7 pb-10"
        innerClass="mx-auto w-full max-w-[820px]"
        rowClass="px-6 @max-[560px]/chat:px-4"
        onBottomChange={(bottom) => (atEnd = bottom)}
      >
        {#snippet row(r)}
          {#if r.kind === 'queued'}
            <div style:padding-top="{spacePx(r.space)}px" class="opacity-75" data-queued>
              {#if r.first}
                <p
                  class="mb-1.5 flex items-center justify-end gap-1.5 text-[11.5px] text-faint"
                  title={t('chat.queuedHint')}
                >
                  <Clock class="size-3" />{t('chat.queued')}
                </p>
              {/if}
              <UserBubble item={r.item}>
                {#snippet actions()}
                  {#if live}<QueuedActions item={r.item} session={live} />{/if}
                {/snippet}
              </UserBubble>
            </div>
          {:else if r.kind === 'lineage'}
            <div style:padding-top="{spacePx(r.space)}px">
              <LineageDivider
                divider={r.divider}
                onOpen={(parent) => ui.openChat(parent, chat.session.projectId)}
              />
            </div>
          {:else if r.kind === 'tail'}
            {#if live}
              <div style:padding-top="{spacePx(r.space)}px">
                <TailRow
                  tail={r.tail}
                  session={live}
                  onRetry={() => void sessions.retry(id)}
                  onResend={() => void sessions.send(id)}
                  onSignIn={signIn}
                  onOpenCli={() => ui.openSettings('commandLine')}
                  onReload={() => void sessions.reload(id)}
                />
              </div>
            {/if}
          {:else}
            <ChatRowView
              row={r}
              {cwd}
              branchKey={branchFrom?.key ?? null}
              onBranch={(item) => chatActions.askBranch(id, item.itemId)}
            />
          {/if}
        {/snippet}
      </VirtualList>
    </div>

    {#if live}
      <div class="relative mx-auto w-full max-w-[820px] shrink-0 px-6 pb-4 @max-[560px]/chat:px-4">
        <div
          class="pointer-events-none absolute inset-x-0 -top-9 h-9 bg-gradient-to-t from-background to-transparent"
          aria-hidden="true"
        ></div>
        <!-- At the column's edge, not over the text in its middle (ux-audit P2-10). -->
        <div class="absolute -top-12 right-6 z-10 flex items-center gap-2 @max-[560px]/chat:right-4">
          {#if waiting.length > 0 && !atEnd}
            <button
              type="button"
              class="flex h-8 items-center gap-1.5 rounded-full border border-state-attention/40 bg-popover px-3 text-[12.5px] text-state-attention shadow-popover transition-colors hover:bg-hover"
              onclick={jumpToCard}
            >
              <CircleAlert class="size-3.5" />
              {waiting.length === 1 ? t('chat.needsYou.one') : t('chat.needsYou', { count: waiting.length })}
            </button>
          {/if}
          {#if !atEnd}
            <button
              type="button"
              class="grid size-8 place-items-center rounded-full border border-border-strong bg-popover text-muted-foreground shadow-popover transition-colors hover:text-foreground"
              aria-label={t('chat.jumpToLatest')}
              title={t('chat.jumpToLatest')}
              onclick={() => list?.scrollToBottom()}
            >
              <ArrowDown class="size-4" />
            </button>
          {/if}
        </div>

        <!-- W2-10: Esc and Stop confirm what ends while background work runs. -->
        <StopConfirm session={live} />
        <!-- W3-01a: an interrupt spared the background tasks. -->
        <KeptNote session={live} />

        {#if live.actionError}
          <div
            class="mb-2 flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2 text-[12.5px] text-body"
            role="alert"
          >
            <CircleAlert class="size-3.5 shrink-0 text-state-error" />
            <span class="min-w-0 flex-1 select-text">
              {t('chat.actionError', { message: live.actionError.message })}
            </span>
            <button
              type="button"
              class="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
              aria-label={t('common.dismiss')}
              onclick={() => sessions.dismissActionError(id)}
            >
              <X class="size-3.5" />
            </button>
          </div>
        {/if}

        {#if !readOnly}
          <ActivityLine session={live} {cwd} />
        {/if}

        {#if readOnly}
          <!-- A chat from the terminal days: readable, but it cannot continue as a chat. -->
          <div
            class="flex items-center gap-3.5 rounded-2xl border border-border bg-card px-4 py-3.5"
            data-read-only
          >
            <SquareTerminal class="size-[18px] shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] leading-5 font-medium text-foreground">{t('chat.readOnly.title')}</p>
              <p class="text-[12.5px] leading-5 text-muted-foreground">{t('chat.readOnly.body')}</p>
            </div>
            <Button variant="outline" size="sm" onclick={() => ui.newChat(chat.session.projectId)}>
              <SquarePen />{t('sidebar.newChat')}
            </Button>
            <!-- W3-12: a branch goes on with it as a structured chat. -->
            <Button
              size="sm"
              disabled={!sessions.available}
              onclick={() => chatActions.askBranch(id)}
              data-branch-terminal
            >
              <GitFork />{t('branch.item')}
            </Button>
          </div>
        {:else}
          <ChatComposer session={live} />
        {/if}
      </div>
    {/if}
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-live-region>
      {#if announcement}
        {#key announcement.n}
          <p>
            {announcement.kind === 'finished'
              ? t('chat.announce.finished')
              : t('chat.announce.card', { tool: announcement.tool })}
          </p>
        {/key}
      {/if}
    </div>
  </section>
  {#if pathMenu.used}
    <!-- The path menu loads the first time it opens (W3-06b). -->
    {#await import('./chat/PathMenu.svelte') then m}
      <m.default menu={pathMenu} sessionId={id} {cwd} />
    {/await}
  {/if}
</div>
