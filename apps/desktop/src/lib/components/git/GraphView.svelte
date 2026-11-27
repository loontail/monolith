<script lang="ts">
  // The history of a checkout (docs/design/redesign/git.md 2.5): the uncommitted changes, then every commit
  // the names reach, with its lanes. Rows are drawn as they are seen; older commits are read on the way
  // down, and new ones leave the view where it is.
  import { tick, untrack } from 'svelte';
  import {
    ContextMenu,
    ErrorState,
    IconButton,
    LoadingState,
    SearchField,
    Spinner,
  } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import type { Tip } from '$lib/git/api';
  import type { CellRow } from '$lib/git/graph/layout';
  import { columnWidth, ROW } from '$lib/git/graph/paths';
  import { AHEAD } from '$lib/git/graph/store.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { keyOfTip, tipsByCommit } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitMenu from './CommitMenu.svelte';
  import GraphRow from './GraphRow.svelte';
  import WorkMenu from './WorkMenu.svelte';

  let { projectId, repo, visible }: { projectId: string; repo: RepoState; visible: boolean } = $props();
  const t = i18n.t;
  const uid = $props.id();
  const OVER = 8;

  let graph = $derived(repo.graph);
  let box = $state<HTMLElement>();
  let scrollTop = $state(0);
  let height = $state(0);

  $effect(() => {
    if (visible) return minute.follow();
  });

  // ---- The rows ----

  // The store's rows grow in place as they stream: they are read through it, which tells who reads them.
  /** The uncommitted changes are the first row. */
  let total = $derived(graph.commits.length + 1);
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - OVER));
  let to = $derived(Math.min(total, Math.ceil((scrollTop + height) / ROW) + OVER));
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i));
  let tips = $derived(tipsByCommit(repo.refs?.tips ?? []));
  let dirty = $derived(
    repo.groups.conflicts.length + repo.groups.changes.length + repo.groups.staged.length > 0,
  );
  let first = $derived<CellRow>({
    lane: 0,
    pieces:
      graph.head !== null && graph.commits.length > 0 ? [{ kind: 'out', from: 0, to: 0, dashed: true }] : [],
  });
  let failure = $derived(
    graph.state === 'failed' ? graph.error : graph.commits.length === 0 ? repo.refsError : null,
  );
  let at = $derived.by(() => {
    const { selection } = repo;
    if (selection.kind === 'work') return 0;
    return selection.kind === 'commit' ? graph.indexOf(selection.id) + 1 : 0;
  });
  let onRow = $derived(repo.selection.kind !== 'stash' && (repo.selection.kind === 'work' || at > 0));
  const idOf = (row: number) => `${uid}-${row}`;

  $effect(() => {
    graph.lastShown = Math.max(0, to - 1);
    if (to >= total - AHEAD && graph.more && graph.state === 'ready') void graph.loadMore();
  });

  // ---- New commits leave the view where it is ----

  let anchor: { id: string; offset: number } | null = null;
  function onscroll() {
    if (!box) return;
    scrollTop = box.scrollTop;
    const row = Math.floor(scrollTop / ROW);
    const commit = row > 0 ? graph.commits[row - 1] : undefined;
    anchor = commit && scrollTop >= 1 ? { id: commit.id, offset: scrollTop - row * ROW } : null;
  }
  $effect(() => {
    void graph.version;
    if (!box || !anchor) return;
    const row = graph.indexOf(anchor.id) + 1;
    if (row <= 0) return;
    const place = row * ROW + anchor.offset;
    if (Math.abs(place - box.scrollTop) >= 1) box.scrollTop = place;
  });

  // Another checkout: from the top.
  $effect(() => {
    void repo.id;
    untrack(() => {
      anchor = null;
      if (box) box.scrollTop = 0;
    });
  });

  function see(row: number, middle = false) {
    if (!box) return;
    const top = row * ROW;
    if (top >= box.scrollTop && top + ROW <= box.scrollTop + box.clientHeight) return;
    if (middle) box.scrollTop = Math.max(0, top - box.clientHeight / 2 + ROW / 2);
    else box.scrollTop = top < box.scrollTop ? top : top + ROW - box.clientHeight;
  }

  // A name of the refs, or a commit from elsewhere: the graph goes there.
  $effect(() => {
    const asked = repo.reveal;
    if (!asked || !visible) return;
    untrack(() => void reveal(asked.id));
  });
  async function reveal(id: string) {
    const row = await graph.ensure(id);
    await tick();
    if (row >= 0) see(row + 1, true);
    if (repo.reveal?.id === id) repo.reveal = null;
  }

  function select(row: number) {
    const commit = graph.commits[row - 1];
    repo.select(commit ? { kind: 'commit', id: commit.id } : { kind: 'work' });
  }

  function pill(tip: Tip) {
    const key = keyOfTip(tip);
    if (key === null) return;
    repo.ref = key;
    const rows = document.querySelectorAll<HTMLElement>('[data-ref-row]');
    [...rows]
      .find((el) => el.dataset.refRow === key && !el.closest('[inert]'))
      ?.scrollIntoView({ block: 'nearest' });
  }

  function go(row: number) {
    const next = Math.max(0, Math.min(total - 1, row));
    select(next);
    see(next);
  }

  function onkeydown(event: KeyboardEvent) {
    const page = Math.max(1, Math.floor(height / ROW) - 1);
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at - 1);
    else if (event.key === 'PageDown') go(at + page);
    else if (event.key === 'PageUp') go(at - page);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(total - 1);
    else if (event.key === 'Enter') focusColumn();
    else return;
    event.preventDefault();
  }

  function focusColumn() {
    const column = box?.closest('[data-git-tab]')?.querySelector<HTMLElement>('[data-git-column]');
    column?.querySelector<HTMLElement>('button:not(:disabled), textarea, [tabindex="0"]')?.focus();
  }

  // ---- Finding a commit ----

  let finding = $state(false);
  let wanted = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let searching = $state(false);
  let nothing = $state(false);
  let hits = $derived(finding ? graph.find(wanted) : []);
  let tinted = $derived(new Set(hits));

  /** Ctrl+F. */
  export function find() {
    finding = true;
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  }

  function close() {
    finding = false;
    wanted = '';
    box?.focus({ preventScroll: true });
  }

  function show(row: number) {
    const commit = graph.commits[row];
    if (!commit) return;
    repo.select({ kind: 'commit', id: commit.id });
    see(row + 1, true);
  }

  async function next(step: 1 | -1) {
    if (hits.length > 0) {
      const here = at - 1;
      const found =
        step === 1
          ? (hits.find((i) => i > here) ?? hits[0])
          : (hits.findLast((i) => i < here) ?? hits.at(-1));
      if (found !== undefined) show(found);
      return;
    }
    if (wanted.trim() === '' || searching) return;
    searching = true;
    const asked = wanted;
    const id = await graph.findFurther(asked);
    const row = id === null ? -1 : await graph.ensure(id);
    searching = false;
    if (asked !== wanted) return;
    nothing = row < 0;
    if (row >= 0) show(row);
  }

  function onfindkey(event: KeyboardEvent) {
    if (event.key === 'Enter') void next(event.shiftKey ? -1 : 1);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    } else return;
    event.preventDefault();
  }

  $effect(() => {
    void wanted;
    nothing = false;
  });

  // ---- The menus ----

  let menu = $state.raw<{ id: string } | 'work' | null>(null);
  function oncontextmenucapture(event: MouseEvent) {
    const on = event.target instanceof Element ? event.target : null;
    const key =
      on?.closest<HTMLElement>('[data-git-row]')?.dataset.gitRow ??
      // The menu key asks for the row that is selected.
      (on === box ? (graph.commits[at - 1]?.id ?? 'work') : undefined);
    const { changes, staged } = repo.groups;
    if (key === undefined || (key === 'work' && changes.length + staged.length === 0)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    menu = key === 'work' ? 'work' : { id: key };
    select(key === 'work' ? 0 : graph.indexOf(key) + 1);
  }
</script>

<div
  class="@container/graph flex min-h-0 min-w-0 flex-1 flex-col"
  data-git-graph
  data-git-commits={graph.commits.length}
>
  {#if finding}
    <div class="flex h-8 shrink-0 items-center gap-2 border-b border-line px-1.5" data-git-find>
      <SearchField
        bind:ref={field}
        bind:value={wanted}
        placeholder={t('git.graph.find')}
        busy={searching}
        class="flex-1"
        onkeydown={onfindkey}
      />
      {#if nothing}<span class="shrink-0 text-label text-faint" role="status">
          {t('git.graph.findNone')}
        </span>{/if}
      <IconButton label={t('git.graph.findClose')} icon={X} size="sm" onclick={close} />
    </div>
  {:else}
    <div
      class="flex h-8 shrink-0 items-center gap-2.5 border-b border-line pr-3.5 pl-1.5 text-label text-faint"
      data-measure="git-graph-head"
    >
      <span
        class="w-[126px] shrink-0 truncate text-right @max-[560px]/graph:w-[90px] @max-[480px]/graph:hidden"
      >
        {t('git.graph.refs')}
      </span>
      <span class="flex shrink-0 items-center gap-2" style:width="{columnWidth(graph.lanes)}px">
        {t('git.graph.graph')}
        {#if graph.busy && graph.state === 'ready'}<Spinner />{/if}
      </span>
      <span class="min-w-0 flex-1 truncate">{t('git.graph.message')}</span>
      <span class="w-5 shrink-0 @max-[700px]/content:hidden @max-[560px]/graph:hidden">
        {t('git.graph.by')}
      </span>
      <span class="w-[52px] shrink-0 @max-[700px]/content:hidden">{t('git.graph.when')}</span>
    </div>
  {/if}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <!-- Until the first commits are read the list is as high as its rows, and what it says of
             them stands under it: a list box holds options only. -->
        <div
          {...props}
          bind:this={box}
          bind:clientHeight={height}
          class={['min-h-0 overflow-y-auto focus-inset', graph.commits.length > 0 ? 'flex-1' : 'shrink-0']}
          role="listbox"
          tabindex="0"
          aria-label={t('git.graph.list')}
          aria-activedescendant={onRow && at >= from && at < to ? idOf(at) : undefined}
          {onscroll}
          {onkeydown}
          {oncontextmenucapture}
          data-git-rows
        >
          <div class="relative" style:height="{total * ROW}px">
            <div class="absolute inset-x-0" style:top="{from * ROW}px">
              {#each shown as row (row === 0 ? 'work' : (graph.commits[row - 1]?.id ?? row))}
                {@const commit = row === 0 ? null : (graph.commits[row - 1] ?? null)}
                {@const cell = row === 0 ? first : graph.cells[row - 1]}
                {#if cell && (row === 0 || commit)}
                  <GraphRow
                    id={idOf(row)}
                    {commit}
                    cells={cell}
                    lanes={graph.lanes}
                    tips={commit ? tips.get(commit.id) : undefined}
                    selected={onRow && row === at}
                    hit={row > 0 && tinted.has(row - 1)}
                    {dirty}
                    onclick={() => select(row)}
                    onpill={pill}
                  />
                {/if}
              {/each}
            </div>
          </div>
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('git.graph.list')}>
      {#if menu === 'work'}
        <WorkMenu {repo} />
      {:else if menu}
        <CommitMenu {projectId} {repo} id={menu.id} />
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
  {#if failure}
    <div class="shrink-0 px-3.5 py-2" data-git-graph-state="failed">
      <ErrorState
        scale="row"
        text={t('git.graph.failed', { reason: failure.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
      />
    </div>
  {:else if graph.commits.length === 0 && repo.head?.kind === 'unborn'}
    <p class="shrink-0 px-3.5 py-2 text-row text-faint" data-git-graph-state="none">{t('git.graph.none')}</p>
  {:else if graph.commits.length === 0}
    <div class="shrink-0 px-3.5 py-2" data-git-graph-state="loading">
      <LoadingState scale="row" text={t('git.graph.loading')} />
    </div>
  {/if}
</div>
