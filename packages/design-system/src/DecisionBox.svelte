<script lang="ts">
  // What a decision is about, in full: a command, a path, the text of a plan. A long one scrolls
  // from `max` px. A box sunk into its card: the ground's tone in the line's ring, unlit (under glass
  // the ring inside its box, so its words stand a card's 14 from its edge; under forced colours past
  // the border's pixel).
  import { cn } from './base/utils';
  import { scrollStop } from './scroll';
  import type { DecisionBoxProps } from './types';

  let { mono = true, max, class: className, children, ...rest }: DecisionBoxProps = $props();
</script>

<div
  class={cn(
    'rounded-md border border-line surface-ground px-card py-2.5 wrap-anywhere whitespace-pre-wrap select-text glass:border-0 glass:inset-ring glass:inset-ring-line',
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
