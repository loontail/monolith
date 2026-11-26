<script lang="ts">
  import { cn } from '$lib/utils';
  import { fullText } from './text';
  import type { PickGroupProps } from './types';

  let { label, strong = false, right, children }: PickGroupProps = $props();

  const id = $props.id();
</script>

<div role="group" aria-labelledby={id}>
  <div class={cn('flex items-center gap-2 px-2.5', strong ? 'h-7' : 'pt-2 pb-1')}>
    <span
      {id}
      class={cn('min-w-0 truncate', strong ? 'text-row font-semibold' : 'text-label text-faint')}
      use:fullText
    >
      {label}
    </span>
    {@render right?.()}
  </div>
  {@render children()}
</div>
