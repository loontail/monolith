<script lang="ts">
  // The commits that changed a file, newest first and through its renames (docs/design/redesign/git.md
  // 2.7): its subject, who and when; 200 at a time. A click shows what that commit changed in the file;
  // the list stays (hidden) meanwhile, so that it comes back with its pages and where it was scrolled.
  import { tick } from 'svelte';
  import { Button, ErrorState, EmptyState, LoadingState, Pressable, Tip } from '$lib/components/ui';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitApi, type GitError, type HistoryRow } from '$lib/git/api';
  import { errorOf } from '$lib/git/errors';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';

  interface Props {
    repoId: string;
    path: string;
    /** Start at this commit instead of HEAD. */
    rev?: string | null;
    /** The row whose diff showed last. */
    selected?: string | null;
    /** A commit's diff shows in its place. */
    hidden?: boolean;
    /** A commit's diff of the file; `from` where that commit renamed it. */
    onpick: (row: HistoryRow, from: string | null) => void;
  }

  let { repoId, path, rev = null, selected = null, hidden = false, onpick }: Props = $props();
  const t = i18n.t;
  const LATE_MS = 150;

  let rows = $state.raw<readonly HistoryRow[]>([]);
  let more = $state(false);
  let reading = $state(false);
  let late = $state(false);
  let error = $state.raw<GitError | null>(null);
  let turn = 0;
  let pane = $state<HTMLElement>();
  /** How far the list was scrolled while it showed. */
  let scrolled = 0;

  async function read(skip: number): Promise<void> {
    const mine = ++turn;
    reading = true;
    const timer = setTimeout(() => {
      if (mine === turn) late = true;
    }, LATE_MS);
    try {
      const r = await gitApi.gitFileHistory(repoId, path, rev, skip);
      if (mine !== turn) return;
      if (r.status === 'ok') {
        rows = skip === 0 ? r.data.rows : [...rows, ...r.data.rows];
        more = r.data.more;
        error = null;
      } else if (r.error.code !== 'cancelled') error = r.error;
    } catch (e) {
      if (mine === turn) error = errorOf(e);
    } finally {
      clearTimeout(timer);
      if (mine === turn) {
        reading = false;
        late = false;
      }
    }
  }

  $effect(() => {
    void [repoId, path, rev];
    rows = [];
    more = false;
    error = null;
    scrolled = 0;
    void read(0);
    return () => void turn++;
  });
  $effect(() => {
    if (!hidden) return minute.follow();
  });

  // A hidden list is not laid out, and forgets how far it was scrolled.
  $effect(() => {
    if (hidden || !pane) return;
    const at = pane;
    void tick().then(() => (at.scrollTop = scrolled));
  });

  /** Where a commit's file came from: the path of the commit before it in the list. */
  const fromOf = (i: number): string | null => {
    const older = rows[i + 1];
    const row = rows[i];
    return row && older && older.path !== row.path ? older.path : null;
  };

  let list = $state<HTMLElement>();
  function onkeydown(event: KeyboardEvent): void {
    const all = [...(list?.querySelectorAll<HTMLElement>('[data-git-history-row]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to =
      event.key === 'ArrowDown'
        ? at + 1
        : event.key === 'ArrowUp'
          ? at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? all.length - 1
              : null;
    if (to === null || at < 0) return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  }
</script>

<div
  bind:this={pane}
  class={['min-h-0 flex-1 overflow-y-auto py-1.5', hidden && 'hidden']}
  onscroll={(e) => {
    if (!hidden) scrolled = e.currentTarget.scrollTop;
  }}
  data-git-history={path}
>
  {#if error && rows.length === 0}
    <div class="px-[18px] py-1">
      <ErrorState
        scale="row"
        text={t('git.history.failed', { reason: error.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void read(0) }]}
      />
    </div>
  {:else if rows.length === 0 && reading}
    {#if late}<div class="px-[18px] py-1">
        <LoadingState scale="row" text={t('git.history.reading')} />
      </div>{/if}
  {:else if rows.length === 0}
    <div class="px-[18px] py-1"><EmptyState scale="row" text={t('git.history.none')} /></div>
  {:else}
    <div bind:this={list} role="list" aria-label={t('git.history.label', { file: visibleText(path) })}>
      {#each rows as row, i (row.id)}
        <div role="listitem">
          <Pressable
            inset
            class={[
              'flex h-[38px] w-full min-w-0 items-center gap-2.5 px-[18px] text-left',
              row.id === selected ? 'bg-selected' : 'over:bg-hover',
            ]}
            aria-current={row.id === selected ? 'true' : undefined}
            onclick={() => onpick(row, fromOf(i))}
            {onkeydown}
            data-git-history-row={row.id}
          >
            <span class="min-w-0 flex-1 truncate">{visibleText(row.subject)}</span>
            <AuthorMark name={row.author.name} email={row.author.email} />
            <Tip text={fullTime(row.at)}>
              {#snippet children({ props })}
                <span {...props} class="w-[52px] shrink-0 text-right text-faint tabular-nums">
                  {shortAge(row.at, minute.now)}
                </span>
              {/snippet}
            </Tip>
          </Pressable>
        </div>
      {/each}
    </div>
    {#if error}
      <!-- The next page could not be read: what is listed stays. -->
      <div class="px-[18px] py-1.5">
        <ErrorState
          scale="row"
          text={t('git.history.failed', { reason: error.message })}
          actions={[{ label: t('git.tryAgain'), busy: reading, onclick: () => void read(rows.length) }]}
        />
      </div>
    {:else if more}
      <div class="px-[18px] py-1.5">
        <Button variant="ghost" size="sm" busy={reading} onclick={() => void read(rows.length)}>
          {t('git.history.more')}
        </Button>
      </div>
    {/if}
  {/if}
</div>
