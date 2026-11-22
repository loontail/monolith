<script lang="ts">
  // The proposed edit as a unified diff, built only from the request's strings (brief 8.4).
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import { diffCounts, foldContext, type EditDiff } from '$lib/cards/diff';
  import { i18n } from '$lib/i18n/index.svelte';

  let { diffs }: { diffs: EditDiff[] } = $props();
  const t = i18n.t;
</script>

<div class="flex flex-col gap-2">
  {#each diffs as diff, i (i)}
    {@const counts = diffCounts(diff.lines)}
    <section class="overflow-hidden rounded-lg border border-border bg-background">
      <header
        class="flex items-center gap-2 border-b border-border bg-hover px-3 py-1.5 text-[12px] text-muted-foreground"
      >
        {#if diff.whole}<FilePlus class="size-3.5 shrink-0" />{:else}<FilePen
            class="size-3.5 shrink-0"
          />{/if}
        <span
          class="min-w-0 flex-1 truncate font-mono text-body select-text [direction:rtl] text-left"
          title={diff.file}
        >
          <bdi>{diff.file || t('card.diff.noFile')}</bdi>
        </span>
        {#if diff.index !== null}<span class="shrink-0">{t('card.diff.edit', { n: diff.index })}</span>{/if}
        {#if diff.replaceAll}<span class="shrink-0 text-state-attention">
            {t('card.diff.replaceAll')}
          </span>{/if}
        {#if diff.whole}<span class="shrink-0">{t('card.diff.whole')}</span>{/if}
        <span class="shrink-0 font-mono tabular-nums">
          <span class="text-state-done">+{counts.added}</span>
          <span class="text-state-error">−{counts.removed}</span>
        </span>
      </header>
      <div class="max-h-80 overflow-auto py-1 font-mono text-[12px] leading-[1.55] select-text">
        {#each foldContext(diff.lines) as row, r (r)}
          {#if row.kind === 'gap'}
            <div class="px-3 py-0.5 text-[11.5px] text-faint">
              {t('card.diff.unchanged', { count: row.count })}
            </div>
          {:else}
            <div
              class={[
                'flex min-w-max',
                row.kind === 'add' && 'bg-state-done/10 text-foreground',
                row.kind === 'del' && 'bg-state-error/10 text-body',
                row.kind === 'context' && 'text-muted-foreground',
              ]}
            >
              <span
                class={[
                  'w-6 shrink-0 text-center select-none',
                  row.kind === 'add' && 'text-state-done',
                  row.kind === 'del' && 'text-state-error',
                ]}
                aria-hidden="true"
              >
                {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
              </span>
              <span class="pr-3 whitespace-pre">{row.text || ' '}</span>
            </div>
          {/if}
        {/each}
      </div>
    </section>
  {/each}
</div>
