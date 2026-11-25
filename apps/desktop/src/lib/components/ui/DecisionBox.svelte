<script lang="ts">
  // What a decision is about, in full: a command, a path, the text of a plan.
  import { cn } from '$lib/utils';
  import type { DecisionBoxProps } from './types';

  let { mono = true, class: className, children, ...rest }: DecisionBoxProps = $props();
</script>

<div
  class={cn(
    'rounded-md border border-line surface-ground px-[13px] py-2.5 wrap-anywhere whitespace-pre-wrap select-text',
    mono && 'mono',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
