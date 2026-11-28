<script lang="ts">
  // A name and what it is.
  import { cn } from '$lib/utils';
  import { fullText } from './text';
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
    density === 'settings' ? 'min-h-10 px-3.5 text-base' : 'min-h-9 px-[13px] text-row',
    className,
  )}
  {...rest}
>
  <span class="max-w-[60%] shrink-0 truncate text-muted" use:fullText>{name}</span>
  <span class="flex min-w-0 flex-1 items-center justify-end gap-2">
    {#if value !== undefined}
      <span class={cn('truncate', toneText[tone], mono && 'mono')} use:fullText>{value}</span>
    {/if}
    {@render children?.()}
  </span>
</div>
