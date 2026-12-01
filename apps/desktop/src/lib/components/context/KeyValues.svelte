<script lang="ts">
  // The key/value lines of a detail in the Context panel: a 72 px key
  // and its value. Names, paths and commands are cut with the whole in their tip; free text (why
  // something failed) wraps, as the Log's does.
  import { fullText, type Tone } from '$lib/components/ui';
  import type { KeyValue } from '$lib/context/model';
  import { cn } from '$lib/utils';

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

<div class="grid gap-[5px]" data-kv>
  {#each rows as row (row.key)}
    <div class="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] gap-2.5" data-kv-row={row.key}>
      <span class="truncate text-muted" use:fullText>{row.key}</span>
      {#if row.wrap}
        <span class={cn('min-w-0 wrap-anywhere', TONE[row.tone ?? 'fg'], row.mono && 'mono')}>
          {row.value}
        </span>
      {:else}
        <span class={cn('truncate', TONE[row.tone ?? 'fg'], row.mono && 'mono')} use:fullText>
          {row.value}
        </span>
      {/if}
    </div>
  {/each}
</div>
