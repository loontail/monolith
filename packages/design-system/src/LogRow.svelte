<script lang="ts">
  // One line of a log: when, what kind, and what happened. Only what happened takes the tone.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { toneText } from './tone';
  import type { LogRowProps } from './types';

  let { time, kind, text, tone = 'fg', class: className, ...rest }: LogRowProps = $props();
</script>

<div
  class={cn(
    'grid grid-cols-[58px_52px_minmax(0,1fr)] gap-2 px-[var(--row-x,var(--space-card-in))] py-card-y text-label leading-note',
    className,
  )}
  {...rest}
>
  <span class="text-muted tabular-nums">{time}</span>
  <CutText text={kind} tip class="text-muted" />
  <span class={cn('min-w-0 wrap-anywhere select-text', toneText[tone])}>
    {#if typeof text === 'string'}{text}{:else}{@render text()}{/if}
  </span>
</div>
