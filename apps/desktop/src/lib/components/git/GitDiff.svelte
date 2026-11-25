<script lang="ts">
  // One file's diff in the Git view (W4-04): of a commit against its first parent, of the
  // index, of the work tree, or an untracked file's text. Only the rows on screen are drawn,
  // so a long diff scrolls like a short one. Text only; hidden characters show as tokens
  // (BT-06). Reads only.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { untrack } from 'svelte';
  import { gitApi, type DiffSource, type FileDiff } from '$lib/git/api';
  import { readAgain } from '$lib/git/compat';
  import { diffCounts, diffNotes, diffRows } from '$lib/git/diff';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import VisibleText from '../cards/VisibleText.svelte';

  let { repoId, source, title }: { repoId: string; source: DiffSource | null; title: string } = $props();
  const t = i18n.t;

  const ROW = 18;
  let result = $state<{ key: string; diff: FileDiff | null; error: string | null } | null>(null);
  let key = $derived(source ? `${repoId}|${JSON.stringify(source)}` : '');

  $effect(() => {
    const k = key;
    // The source object may be rebuilt with the same content: only its key reloads.
    const s = untrack(() => source);
    if (!s) return;
    let gone = false;
    result = { key: k, diff: null, error: null };
    const id = repoId;
    void readAgain(
      () => gitApi.gitDiff(id, s, null),
      () => gone,
    )
      .then((r) => {
        if (gone) return;
        result =
          r.status === 'ok'
            ? { key: k, diff: r.data, error: null }
            : { key: k, diff: null, error: r.error.message };
      })
      .catch((e: unknown) => {
        if (!gone) result = { key: k, diff: null, error: String(e) };
      });
    return () => {
      gone = true;
    };
  });

  let diff = $derived(result?.diff ?? null);
  let rows = $derived(diff ? diffRows(diff) : []);
  let counts = $derived(diff ? diffCounts(diff) : { added: 0, removed: 0 });
  /** What stands in place of the lines. */
  let instead = $derived.by(() => {
    const id = (oid: string | null | undefined) => (oid ?? '').slice(0, 7);
    switch (diff?.what) {
      case 'binary':
        return t('git.diff.binary');
      case 'protected':
        return t('git.diff.protected');
      case 'notDownloaded':
        return t('git.diff.notDownloaded');
      case 'submodule':
        return t('git.diff.submodule', { from: id(diff.submodule?.from), to: id(diff.submodule?.to) });
      default:
        return diff && rows.length === 0 ? diffNotes(diff).join(' · ') || t('git.diff.empty') : null;
    }
  });
  let numberWidth = $derived(
    Math.max(
      3,
      String(rows.reduce((n, r) => Math.max(n, r.kind === 'hunk' ? 0 : (r.new ?? r.old ?? 0)), 0)).length,
    ),
  );

  let scrollTop = $state(0);
  let height = $state(400);
  let box: HTMLElement | undefined = $state();
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 20));
  let to = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 20));

  $effect(() => {
    void key;
    scrollTop = 0;
    if (box) box.scrollTop = 0;
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-git-diff={title}>
  <div class="flex h-7 shrink-0 items-center gap-2 border-b border-line pr-8 pl-3 text-caption text-muted">
    <span class="min-w-0 flex-1 truncate font-mono text-nav" {title}>{title}</span>
    {#if diff?.from}<span class="shrink-0 truncate text-faint">← {diff.from}</span>{/if}
    {#if diff?.what === 'text'}
      <span class="shrink-0 font-mono tabular-nums">
        <span class="text-ok">+{counts.added}</span>
        <span class="text-error">−{counts.removed}</span>
      </span>
    {/if}
  </div>
  {#if !source}
    <p class="p-3 text-caption text-faint">{t('git.diff.pick')}</p>
  {:else if !result || (!result.diff && !result.error)}
    <p class="flex items-center gap-2 p-3 text-caption text-faint">
      <LoaderCircle class="size-3.5 animate-spin" />{t('git.diff.loading')}
    </p>
  {:else if result.error}
    <p class="p-3 text-caption text-error select-text" role="alert">{result.error}</p>
  {:else if instead}
    <p class="p-3 text-caption text-faint">{instead}</p>
  {:else}
    <div
      bind:this={box}
      bind:clientHeight={height}
      class="min-h-0 flex-1 overflow-auto font-mono text-code select-text"
      onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
      data-git-diff-rows={rows.length}
    >
      <div class="relative min-w-max" style:height="{rows.length * ROW}px">
        <div class="absolute inset-x-0" style:top="{from * ROW}px">
          {#each rows.slice(from, to) as row, i (from + i)}
            {#if row.kind === 'hunk'}
              <div
                class="flex items-center bg-diff-hunk px-3 text-faint"
                style:height="{ROW}px"
                style:padding-left="{numberWidth * 2 + 3}ch"
              >
                {row.text}
              </div>
            {:else}
              <div
                class={cn(
                  'flex items-center whitespace-pre',
                  row.kind === 'add' && 'bg-diff-add',
                  row.kind === 'del' && 'bg-diff-del',
                )}
                style:height="{ROW}px"
              >
                <span
                  class={cn(
                    'shrink-0 pr-1 text-right select-none',
                    row.kind === 'context' ? 'text-faint' : 'text-muted',
                  )}
                  style:width="{numberWidth + 1}ch"
                >
                  {row.old ?? ''}
                </span>
                <span
                  class={cn(
                    'shrink-0 pr-1 text-right select-none',
                    row.kind === 'context' ? 'text-faint' : 'text-muted',
                  )}
                  style:width="{numberWidth + 1}ch"
                >
                  {row.new ?? ''}
                </span>
                <span
                  class={cn(
                    'w-4 shrink-0 text-center select-none',
                    row.kind === 'add' ? 'text-ok' : row.kind === 'del' ? 'text-error' : 'text-faint',
                  )}
                >
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
                </span>
                <span class="pr-4 text-fg"><VisibleText text={row.text} /></span>
              </div>
            {/if}
          {/each}
        </div>
      </div>
    </div>
    {#if diff?.truncated}
      <p class="shrink-0 border-t border-line px-3 py-1 text-caption text-faint">
        {t('git.diff.truncated')}
      </p>
    {/if}
  {/if}
</div>
