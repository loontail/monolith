<script lang="ts">
  // What a decision is about, in full: a command, a path, the text of a plan. A long one scrolls
  // from `max` px. A box sunk into its card: the ground's tone in the line's ring, unlit (under glass
  // the ring inside its box, its padding a pixel more).
  import { cn } from '$lib/utils';
  import { scrollStop } from './scroll';
  import type { DecisionBoxProps } from './types';

  let { mono = true, max, class: className, children, ...rest }: DecisionBoxProps = $props();
</script>

<div
  class={cn(
    'rounded-md border border-line surface-ground px-[13px] py-2.5 wrap-anywhere whitespace-pre-wrap select-text glass:border-0 glass:inset-ring glass:inset-ring-line glass:px-[14px] glass:py-[11px]',
    mono && 'mono',
    max !== undefined && 'overflow-y-auto focus-inset',
    className,
  )}
  style:max-height={max === undefined ? undefined : `${max}px`}
  {...rest}
  {@attach scrollStop}
>
  {@render children()}
</div>
