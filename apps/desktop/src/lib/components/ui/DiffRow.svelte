<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    slots: {
      root: 'relative flex h-(--lh-code) items-center gap-2.5 px-[18px] font-mono text-code whitespace-pre',
      gutter: 'w-(--diff-gutter,24px) shrink-0 text-right tabular-nums select-none',
    },
    variants: {
      kind: {
        context: { root: 'text-fg', gutter: 'text-faint' },
        add: { root: 'bg-diff-add text-fg', gutter: 'text-muted' },
        del: { root: 'bg-diff-del text-fg', gutter: 'text-muted' },
        hunk: { root: 'bg-diff-hunk text-faint' },
      },
    },
  });
</script>

<script lang="ts">
  // One row of a diff (design-system.md 2.10): as drawn, plain text on its tint, the numbers at the
  // left. What was added and removed is also said, and shown as a sign where there are no numbers.
  import { i18n } from '$lib/i18n/index.svelte';
  import Pressable from './Pressable.svelte';
  import type { DiffRowProps } from './types';

  let { row, gutter = 'both', selected = false, text, onunfold }: DiffRowProps = $props();

  const t = i18n.t;
</script>

{#if row.kind === 'fold'}
  <Pressable
    inset
    class="flex h-7 w-full items-center border-y border-line px-[18px] text-left text-label text-faint over:bg-hover over:text-fg"
    disabled={!onunfold}
    onclick={onunfold}
  >
    {row.text ?? t('ui.showMore')}
  </Pressable>
{:else if row.kind === 'note'}
  <div class="flex h-7 items-center px-[18px] text-label text-muted">{row.text}</div>
{:else}
  {@const s = look({ kind: row.kind })}
  <div class={s.root()} data-diff={row.kind} aria-current={selected ? 'true' : undefined}>
    {#if selected}<span class="absolute inset-y-0 left-0 w-[3px] bg-fg" aria-hidden="true"></span>{/if}
    {#if 'old' in row}
      {#if gutter === 'both'}
        <span class={s.gutter()} aria-hidden="true">{row.old ?? ''}</span>
        <span class={s.gutter()} aria-hidden="true">{row.new ?? ''}</span>
      {/if}
      {#if row.kind !== 'context'}
        <span class={gutter === 'both' ? 'sr-only' : 'w-2 shrink-0 text-muted select-none'}>
          <span aria-hidden="true">{row.kind === 'add' ? '+' : '−'}</span><span class="sr-only">
            {row.kind === 'add' ? t('ui.status.added') : t('ui.status.removed')}
          </span>
        </span>
      {:else if gutter === 'none'}
        <span class="w-2 shrink-0 select-none"></span>
      {/if}
    {/if}
    <span class="select-text">
      {#if text}{@render text(row.text)}{:else}{row.text}{/if}
    </span>
  </div>
{/if}
