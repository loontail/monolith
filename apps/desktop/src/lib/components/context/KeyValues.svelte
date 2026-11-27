<script lang="ts">
  // The key/value lines of a detail in the Context panel (context-tools.md 2.0, Detail): a 72 px key
  // and its value; a file opens on its click. Names, paths and commands are cut with the whole in
  // their tip; free text (why something failed) wraps, as the Log's does.
  import { fullText, Pressable, type Tone } from '$lib/components/ui';
  import type { KeyValue } from '$lib/context/model';
  import { cn } from '$lib/utils';

  let { rows, onopen }: { rows: readonly KeyValue[]; onopen?: (path: string) => void } = $props();

  const TONE: Record<Tone, string> = {
    fg: 'text-fg',
    muted: 'text-muted',
    attention: 'text-attention',
    ok: 'text-ok',
    error: 'text-error',
  };
</script>

<div class="grid gap-[5px]" data-kv>
  {#each rows as row (row.key)}
    <div class="grid min-w-0 grid-cols-[72px_minmax(0,1fr)] gap-2.5" data-kv-row={row.key}>
      <span class="truncate text-muted" use:fullText>{row.key}</span>
      {#if row.open && onopen}
        {@const path = row.open}
        <Pressable
          class={cn('min-w-0 truncate rounded-sm text-left hover:underline', row.mono && 'mono')}
          onclick={() => onopen(path)}
          data-kv-open
        >
          <span use:fullText>{row.value}</span>
        </Pressable>
      {:else if row.wrap}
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
