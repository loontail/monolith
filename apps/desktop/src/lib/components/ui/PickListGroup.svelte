<script lang="ts">
  import { cn } from '$lib/utils';
  import { menuLabel } from './menu/look';
  import { fullText } from './text';
  import type { PickGroupProps } from './types';

  let { label, strong = false, right, children }: PickGroupProps = $props();

  const id = $props.id();
</script>

<div role="group" aria-labelledby={id}>
  <!-- The words over a group are a menu's; strong ones (Search) are a heading. -->
  <div class={cn('flex items-center gap-2', strong ? 'h-7 px-2' : menuLabel)}>
    <span {id} class={cn('min-w-0 truncate', strong && 'text-row font-semibold')} use:fullText>
      {label}
    </span>
    {@render right?.()}
  </div>
  {@render children()}
</div>
