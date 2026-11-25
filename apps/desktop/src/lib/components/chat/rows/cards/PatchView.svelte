<script lang="ts">
  // An Edit's or a Write's change as the CLI reported it (W3-06b; ide §8.1): its own patch
  // (`structuredPatch`, kept up to 256 KiB) with the old and new line numbers, the file as a
  // link, "Review" (this chat's edits of the file as a diff tab) and "Open" (the file at the
  // first line the edit added). Text only; hidden characters show as tokens (BT-06).
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import { firstChangedLine, patchCounts, patchRows, type EditFacts, type Hunk } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import VisibleText from '../../../cards/VisibleText.svelte';
  import PathLink from '../../PathLink.svelte';
  import { chatPaths, clickOptions } from '../../paths';

  let {
    hunks,
    facts,
    path,
    shownPath,
    sessionId,
  }: { hunks: Hunk[]; facts: EditFacts; path: string; shownPath: string; sessionId: string | null } =
    $props();
  const t = i18n.t;
  const paths = chatPaths();

  /** Rows shown before "Show all". */
  const CAP = 400;
  let rows = $derived(patchRows(hunks));
  let counts = $derived(patchCounts(hunks));
  let line = $derived(firstChangedLine(hunks));
  let all = $state(false);
  let shown = $derived(all ? rows : rows.slice(0, CAP));
  let width = $derived(Math.max(3, String(Math.max(...hunks.map((h) => h.newStart + h.newLines), 1)).length));

  async function open(event: MouseEvent): Promise<void> {
    if (!paths) return;
    event.stopPropagation();
    const resolved = await paths.resolve(path);
    if (resolved) paths.open(resolved, line, clickOptions(event));
  }

  /** This chat's edits of the file as a diff tab (W3-13's view; W4-03 deepens it). */
  function review(): void {
    if (!sessionId) return;
    const full = path.replaceAll('/', '\\');
    const at = full.lastIndexOf('\\');
    const target = {
      scope: { kind: 'chat' as const, id: sessionId },
      base: at > 0 ? full.slice(0, at) : full,
      path: at > 0 ? full.slice(at + 1) : '',
    };
    const title = at > 0 ? full.slice(at + 1) : full;
    layout.open(
      { id: targetId('diff', target), kind: 'diff', title, chatId: sessionId, target },
      { keep: true },
    );
  }
</script>

<section class="overflow-hidden rounded-md border border-line surface-ground" data-patch-view={rows.length}>
  <header class="flex items-center gap-2 border-b border-line bg-hover px-3 py-1.5 text-caption text-muted">
    {#if facts.created}<FilePlus class="size-3.5 shrink-0" />{:else}<FilePen class="size-3.5 shrink-0" />{/if}
    <span class="min-w-0 flex-1 truncate font-mono text-nav">
      <PathLink {path} {line} text={shownPath} class="focus-inset" />
    </span>
    {#if facts.created}<span class="shrink-0">{t('toolCard.patch.created')}</span>{/if}
    {#if facts.userModified}<span class="shrink-0 text-attention">
        {t('toolCard.patch.userModified')}
      </span>{/if}
    <span class="shrink-0 font-mono tabular-nums">
      <span class="text-ok">+{counts.added}</span>
      {#if counts.removed > 0}<span class="text-error">−{counts.removed}</span>{/if}
    </span>
    {#if sessionId && /^[A-Za-z]:[\\/]/u.test(path)}
      <button
        type="button"
        class="shrink-0 rounded-xs px-1.5 py-0.5 hover:bg-ground hover:text-fg"
        data-patch-review
        onclick={(e) => {
          e.stopPropagation();
          review();
        }}
      >
        {t('toolCard.patch.review')}
      </button>
    {/if}
    {#if paths}
      <button
        type="button"
        class="shrink-0 rounded-xs px-1.5 py-0.5 hover:bg-ground hover:text-fg"
        data-patch-open
        onclick={(e) => void open(e)}
      >
        {t('toolCard.patch.open')}
      </button>
    {/if}
  </header>
  <div class="max-h-80 overflow-auto py-1 font-mono text-code select-text">
    {#each shown as row, r (r)}
      {#if row.kind === 'hunk'}
        <div class="px-3 py-0.5 text-caption text-faint select-none">{row.text}</div>
      {:else}
        <div
          class={cn(
            'flex w-max min-w-full',
            row.kind === 'add' && 'bg-diff-add',
            row.kind === 'del' && 'bg-diff-del',
          )}
        >
          <span
            class={cn(
              'shrink-0 pl-2 text-right tabular-nums select-none',
              row.kind === 'context' ? 'text-faint' : 'text-muted',
            )}
            style:width="{width + 1}ch"
          >
            {row.old ?? ''}
          </span>
          <span
            class={cn(
              'shrink-0 pr-2 text-right tabular-nums select-none',
              row.kind === 'context' ? 'text-faint' : 'text-muted',
            )}
            style:width="{width + 2}ch"
          >
            {row.new ?? ''}
          </span>
          <span
            class={cn(
              'w-4 shrink-0 select-none',
              row.kind === 'add' ? 'text-ok' : row.kind === 'del' ? 'text-error' : 'text-faint',
            )}
          >
            {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
          </span>
          <span class="pr-4 whitespace-pre text-fg"><VisibleText text={row.text} /></span>
        </div>
      {/if}
    {/each}
  </div>
  {#if rows.length > CAP || facts.cut}
    <div class="flex items-center gap-3 border-t border-line px-3 py-1 text-caption">
      {#if rows.length > CAP}
        <button type="button" class="text-muted hover:text-fg" onclick={() => (all = !all)}>
          {all ? t('tool.showLess') : t('toolCard.patch.all', { count: rows.length })}
        </button>
      {/if}
      {#if facts.cut}<span class="text-faint">{t('toolCard.patch.cut')}</span>{/if}
    </div>
  {/if}
</section>
