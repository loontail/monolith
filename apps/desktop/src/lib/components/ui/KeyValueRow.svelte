<script lang="ts">
  // A name and what it is, each cut with its ellipsis against its words, whole in its tooltip.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { toneText } from './tone';
  import type { KeyValueRowProps } from './types';

  let {
    name,
    value,
    mono = false,
    tone = 'fg',
    density = 'panel',
    class: className,
    children,
    ...rest
  }: KeyValueRowProps = $props();
</script>

<div
  class={cn(
    'flex min-w-0 items-center gap-3',
    density === 'settings' ? 'min-h-10 px-3.5 text-base' : 'min-h-9 px-[var(--row-x,13px)] text-row',
    className,
  )}
  {...rest}
>
  <CutText text={name} tip class="max-w-[60%] shrink-0 text-muted" />
  <span class="flex min-w-0 flex-1 items-center justify-end gap-2">
    {#if value !== undefined}
      <CutText text={value} tip class={cn(toneText[tone], mono && 'mono')} />
    {/if}
    {@render children?.()}
  </span>
</div>
