<script lang="ts">
  // What a decision is about, in full: a command, a path, the text of a plan. A long one scrolls
  // from `max` px.
  import { cn } from '$lib/utils';
  import { scrollStop } from './scroll';
  import type { DecisionBoxProps } from './types';

  let { mono = true, max, class: className, children, ...rest }: DecisionBoxProps = $props();
</script>

<div
  class={cn(
    'rounded-md border border-line surface-ground px-[13px] py-2.5 wrap-anywhere whitespace-pre-wrap select-text',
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
