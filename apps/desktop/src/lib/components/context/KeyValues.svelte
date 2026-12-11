<script lang="ts">
  // The key/value lines of a detail in the Context panel: a 72 px key
  // and its value. Names, paths and commands are cut with the whole in their tip; free text (why
  // something failed) wraps, as the Log's does.
  import { CutText, type Tone } from '@monolith/design-system';
  import type { KeyValue } from '$lib/context/model';
  import { cn } from '@monolith/design-system/utils';

  let { rows }: { rows: readonly KeyValue[] } = $props();

  const TONE: Record<Tone, string> = {
    fg: 'text-fg',
    muted: 'text-muted',
    attention: 'text-attention',
    ok: 'text-ok',
    error: 'text-error',
    info: 'text-info',
  };
</script>

<div class="grid gap-1" data-kv>
  {#each rows as row (row.key)}
    <div class="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] gap-2.5" data-kv-row={row.key}>
      <CutText text={row.key} tip class="text-muted" />
      {#if row.wrap}
        <span class={cn('min-w-0 wrap-anywhere', TONE[row.tone ?? 'fg'], row.mono && 'mono')}>
          {row.value}
        </span>
      {:else}
        <CutText text={row.value} tip class={cn(TONE[row.tone ?? 'fg'], row.mono && 'mono')} />
      {/if}
    </div>
  {/each}
</div>
