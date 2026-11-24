<script lang="ts">
  // The review queue as a tab (W4-03; ide-layout §2.1, §9): a chat's changes by turn, newest
  // first, then by file, each change one hunk of the CLI's own patch with Keep and Revert,
  // and Keep or Revert for a whole file. The `review` kind shows the whole chat; the `diff`
  // kind one file of it (Changes' "Open as a tab", a tool card's "Review").
  //
  // Nothing here runs by itself (C4): Keep marks changes reviewed and touches no file; Revert
  // is a version-checked write of only a file the chat edited (`review.svelte.ts`).
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import { tick, untrack } from 'svelte';
  import { formatClock } from '$lib/chat/format';
  import { appendBlock, commentsDraft } from '$lib/chat/ranges';
  import { baseName, relativePath } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { WsScope } from '$lib/ipc/bindings';
  import { CHAT_TAB } from '$lib/layout/tabs';
  import { app, layout, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { joinPath, normPath } from '$lib/workspace/agents';
  import { files, review } from '$lib/workspace/files';
  import { openTarget } from '$lib/workspace/open';
  import type { ReviewChange, ReviewFile, ReviewTurn } from '$lib/workspace/review';
  import type { TabViewProps } from '../layout/tab-kinds';
  import ReviewHunk from './ReviewHunk.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let chatId = $derived(
    tab.chatId ?? (tab.target?.scope.kind === 'chat' ? tab.target.scope.id : null) ?? ui.chatId,
  );
  let live = $derived(chatId ? sessions.get(chatId) : undefined);
  let chat = $derived(chatId ? app.chat(chatId) : undefined);
  let title = $derived(live?.title ?? chat?.session.title ?? '');
  let cwd = $derived(live?.init?.cwd ?? (chat ? (app.project(chat.session.projectId)?.path ?? null) : null));
  /** A diff tab shows one file. */
  let only = $derived(
    tab.kind === 'diff' && tab.target ? normPath(joinPath(tab.target.base, tab.target.path)) : null,
  );
  let showDone = $state(false);

  interface Shown {
    turn: ReviewTurn;
    files: { file: ReviewFile; waiting: ReviewChange[]; changes: ReviewChange[] }[];
  }

  let turns = $derived(chatId ? review.turns(chatId) : []);
  let waiting = $derived(chatId ? review.count(chatId, only ?? undefined) : 0);
  let shown = $derived.by((): Shown[] => {
    const id = chatId;
    if (!id) return [];
    return turns.flatMap((turn): Shown[] => {
      const list = turn.files
        .filter((f) => only === null || f.key === only)
        .map((file) => {
          const pending = review.pendingOf(id, file.changes);
          return { file, waiting: pending, changes: showDone ? file.changes : pending };
        })
        .filter((f) => f.changes.length > 0);
      return list.length ? [{ turn, files: list }] : [];
    });
  });
  let total = $derived(turns.some((tn) => tn.files.some((f) => only === null || f.key === only)));

  /** A file's open tab has unsaved edits: its Revert waits for a save. */
  function dirty(file: ReviewFile): boolean {
    return [...files.docs.values()].some((d) => d.isDirty && normPath(d.path) === file.key);
  }

  function keep(changes: readonly ReviewChange[]): void {
    if (chatId) review.keep(chatId, changes);
  }

  function revert(file: ReviewFile, changes: readonly ReviewChange[]): void {
    if (chatId)
      void review.revert(
        chatId,
        file.path,
        changes.map((c) => c.id),
      );
  }

  let comments = $derived(chatId ? (review.comments.get(chatId) ?? []) : []);

  /** The comments become one draft in this chat's composer; nothing is sent (C4). */
  function toDraft(): void {
    if (!chatId || !live) return;
    const list = review.takeComments(chatId);
    if (list.length === 0) return;
    sessions.editDraft(chatId, appendBlock(live.draft, commentsDraft(list, cwd)));
    if (layout.pinnedChat === chatId || ui.chatId === chatId) layout.activate(CHAT_TAB);
  }

  async function openFile(file: ReviewFile): Promise<void> {
    if (!chatId) return;
    const r = await workspace.fsResolve({ kind: 'chat', id: chatId } as WsScope, [file.path]);
    const at = r.status === 'ok' ? r.data[0] : null;
    const root = at
      ? (await files.roots({ kind: 'chat', id: chatId } as WsScope)).find((x) => x.id === at.root)
      : null;
    if (!at || !root) return;
    const first = file.changes.find((c) => c.hunk && !c.anywhere)?.hunk?.newStart ?? null;
    openTarget(
      { scope: { kind: 'chat', id: chatId } as WsScope, base: root.path, path: at.path },
      { kind: 'text', size: 0 },
      { keep: true, line: first, asText: true },
    );
  }

  const folded = $state<Record<string, boolean>>({});

  // Opened at a turn or a file: scroll there once it shows.
  let scroller: HTMLElement | undefined = $state();
  $effect(() => {
    const focus = tab.find
      ? `[data-review-file="${CSS.escape(tab.find)}"]`
      : tab.line !== null && tab.line !== undefined
        ? `[data-review-turn="${tab.line}"]`
        : null;
    if (!visible || !focus || !scroller) return;
    void shown.length;
    untrack(() => {
      void tick().then(() => scroller?.querySelector(focus)?.scrollIntoView({ block: 'start' }));
    });
  });
</script>

<div class="flex h-full min-h-0 flex-col bg-background" data-review-view={tab.kind}>
  <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4 text-[12px]">
    <span class="min-w-0 truncate text-muted-foreground">
      {#if only && tab.target}{tab.target.path}{:else}{title
          ? t('review.titleOf', { chat: title })
          : t('review.title')}{/if}
    </span>
    {#if waiting > 0}
      <span class="shrink-0 text-faint" data-review-waiting={waiting}>
        {t('review.waiting', { count: waiting })}
      </span>
    {/if}
    <span class="ml-auto flex shrink-0 items-center gap-1">
      {#if total}
        <button
          type="button"
          class="h-6 rounded px-2 text-muted-foreground hover:bg-hover hover:text-foreground"
          aria-pressed={showDone}
          onclick={() => (showDone = !showDone)}
        >
          {t(showDone ? 'review.hideDone' : 'review.showDone')}
        </button>
      {/if}
      {#if comments.length > 0}
        <button
          type="button"
          class="h-6 rounded border border-border-strong px-2 text-foreground hover:bg-hover"
          title={t('review.comments.title')}
          data-review-to-draft={comments.length}
          onclick={toDraft}
        >
          {t(comments.length === 1 ? 'review.comments.one' : 'review.comments', { count: comments.length })}
        </button>
      {/if}
      {#if waiting > 0 && chatId}
        <button
          type="button"
          class="h-6 rounded border border-border-strong px-2 text-foreground hover:bg-hover"
          data-review-keep-all
          onclick={() => {
            if (!chatId) return;
            if (only) keep(shown.flatMap((s) => s.files.flatMap((f) => f.waiting)));
            else review.keepAll(chatId);
          }}
        >
          {t('review.keepAll')}
        </button>
      {/if}
    </span>
  </div>

  <div class="min-h-0 flex-1 overflow-auto px-4 pt-3 pb-6" bind:this={scroller}>
    {#if !live}
      <p class="text-[13px] text-faint">{t('review.noChat')}</p>
    {:else if !total}
      <p class="text-[13px] text-faint">{t(only ? 'review.fileEmpty' : 'review.empty')}</p>
    {:else if shown.length === 0}
      <p class="text-[13px] text-faint" data-review-all-done>{t('review.allDone')}</p>
    {:else}
      <div class="mx-auto flex max-w-[1040px] flex-col gap-5">
        {#each shown as item (item.turn.turn)}
          <section class="flex flex-col gap-2" data-review-turn={item.turn.turn}>
            <header class="flex h-6 items-center gap-2 text-[12px] text-muted-foreground">
              <span class="font-medium text-foreground">{t('review.turn', { n: item.turn.turn + 1 })}</span>
              {#if item.turn.at}<span class="text-faint tabular-nums">{formatClock(item.turn.at)}</span>{/if}
              <span class="text-faint">·</span>
              <span>
                {t(item.turn.files.length === 1 ? 'review.turnSummary.one' : 'review.turnSummary', {
                  count: item.turn.files.length,
                })}
              </span>
              <span class="font-mono text-[11.5px] tabular-nums">
                <span class="text-state-done">+{item.turn.added}</span>
                <span class="text-state-error">−{item.turn.removed}</span>
              </span>
              {#if !only && item.files.some((f) => f.waiting.length > 0)}
                <button
                  type="button"
                  class="ml-auto h-6 rounded px-2 text-muted-foreground hover:bg-hover hover:text-foreground"
                  onclick={() => keep(item.files.flatMap((f) => f.waiting))}
                >
                  {t('review.keepTurn')}
                </button>
              {/if}
            </header>
            {#each item.files as entry (entry.file.key)}
              {@const file = entry.file}
              {@const fold = `${item.turn.turn}|${file.key}`}
              {@const blocked = dirty(file)}
              {@const busy = !!chatId && review.busy.has(`${chatId}|${file.key}`)}
              <article class="overflow-hidden rounded-lg border border-border" data-review-file={file.key}>
                <header class="flex h-8 items-center gap-2 border-b border-border bg-hover px-2 text-[12px]">
                  <button
                    type="button"
                    class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    aria-expanded={!folded[fold]}
                    title={file.path}
                    onclick={() => (folded[fold] = !folded[fold])}
                  >
                    <ChevronRight
                      class={cn(
                        'size-3.5 shrink-0 text-faint transition-transform',
                        !folded[fold] && 'rotate-90',
                      )}
                    />
                    {#if file.created}<FilePlus
                        class="size-3.5 shrink-0 text-muted-foreground"
                      />{:else}<FilePen class="size-3.5 shrink-0 text-muted-foreground" />{/if}
                    <span class="truncate font-medium text-foreground">{baseName(file.path)}</span>
                    <span class="truncate text-faint">
                      {relativePath(file.path, cwd).split('/').slice(0, -1).join('/')}
                    </span>
                  </button>
                  <span class="shrink-0 font-mono text-[11.5px] tabular-nums">
                    <span class="text-state-done">+{file.added}</span>
                    <span class="text-state-error">−{file.removed}</span>
                  </span>
                  <span class="shrink-0 text-[11.5px] text-faint">
                    {entry.waiting.length
                      ? t('review.waiting', { count: entry.waiting.length })
                      : t('review.done')}
                  </span>
                  <button
                    type="button"
                    class="h-6 shrink-0 rounded px-2 text-muted-foreground hover:bg-background hover:text-foreground"
                    onclick={() => void openFile(file)}
                  >
                    {t('review.openFileTab')}
                  </button>
                  {#if entry.waiting.length > 0}
                    <button
                      type="button"
                      class="h-6 shrink-0 rounded border border-border-strong px-2 text-foreground hover:bg-background"
                      data-review-keep-file
                      onclick={() => keep(entry.waiting)}
                    >
                      {t('review.keepFile')}
                    </button>
                    {#if entry.waiting.some((c) => c.kind !== 'opaque')}
                      <button
                        type="button"
                        class="h-6 shrink-0 rounded border border-border-strong px-2 text-foreground hover:bg-background disabled:opacity-50"
                        disabled={busy || blocked}
                        title={blocked ? t('review.error.dirty') : undefined}
                        data-review-revert-file
                        onclick={() => revert(file, entry.waiting)}
                      >
                        {t(file.created ? 'review.revertCreated' : 'review.revertFile')}
                      </button>
                    {/if}
                  {/if}
                </header>
                {#if !folded[fold]}
                  {#each entry.changes as change (change.id)}
                    <ReviewHunk
                      {change}
                      decision={chatId ? review.decision(chatId, change.id) : null}
                      error={review.errors.get(change.id)}
                      {busy}
                      canRevert={!blocked}
                      onkeep={() => keep([change])}
                      onrevert={() => revert(file, [change])}
                      path={file.path}
                      comments={comments.filter((c) => c.changeId === change.id)}
                      oncomment={(c) => chatId && review.comment(chatId, c)}
                    />
                  {/each}
                {/if}
              </article>
            {/each}
          </section>
        {/each}
      </div>
    {/if}
  </div>
</div>
