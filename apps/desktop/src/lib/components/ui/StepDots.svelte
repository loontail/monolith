<script lang="ts">
  // Where one is in a few steps (the questions of a card): a dot of 6 px each, filled once its step is
  // done, the current one in `fg`. No numbers; the name says them.
  import { cn } from '$lib/utils';
  import type { StepDotsProps } from './types';

  let { done, current, label, class: className, ...rest }: StepDotsProps = $props();
</script>

<span {...rest} role="img" aria-label={label} class={cn('flex shrink-0 items-center gap-[5px]', className)}>
  {#each done as filled, i (i)}
    <span
      class={cn(
        'size-1.5 rounded-full border',
        i === current ? 'border-fg' : 'border-line-strong',
        filled && (i === current ? 'bg-fg' : 'bg-muted'),
      )}
      data-dot={filled ? 'done' : 'open'}
      data-current={i === current ? '' : undefined}
    ></span>
  {/each}
</span>
