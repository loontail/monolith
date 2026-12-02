<script lang="ts">
  import { cn } from '$lib/utils';
  import { menuLabel } from './menu/look';
  import CutText from './CutText.svelte';
  import type { PickGroupProps } from './types';

  let { label, strong = false, right, children }: PickGroupProps = $props();

  const id = $props.id();
</script>

<div role="group" aria-labelledby={id}>
  <!-- The words over a group are a menu's; strong ones (Search) are a heading. -->
  <div class={cn('flex items-center gap-2', strong ? 'h-7 px-2' : menuLabel)}>
    <CutText {id} text={label} tip class={strong ? 'text-row font-semibold' : undefined} />
    {@render right?.()}
  </div>
  {@render children()}
</div>
