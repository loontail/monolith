<script lang="ts">
  import { cn } from '$lib/utils';
  import { menuLabel } from './menu/look';
  import CutText from './CutText.svelte';
  import type { PickGroupProps } from './types';

  let { label, strong = false, right, children }: PickGroupProps = $props();

  const id = $props.id();
</script>

<div role="group" aria-labelledby={id}>
  <!-- The words over a group are a menu's; the command bar's (`strong`) start where its rows' words
       do, 12 px in. -->
  <div class={cn('flex items-center gap-2', menuLabel, strong && 'px-3')}>
    <CutText {id} text={label} tip />
    {@render right?.()}
  </div>
  {@render children()}
</div>
