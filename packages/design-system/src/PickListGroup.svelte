<script lang="ts">
  import { cn } from './base/utils';
  import { menuLabel } from './menu/look';
  import CutText from './CutText.svelte';
  import type { PickGroupProps } from './types';

  let { label, right, children }: PickGroupProps = $props();

  const id = $props.id();
</script>

<div role="group" aria-labelledby={id}>
  <!-- The words over a group are a menu's, also in the command bar. -->
  <div class={cn(menuLabel, 'items-center gap-2')}>
    <CutText {id} text={label} tip />
    {@render right?.()}
  </div>
  {@render children()}
</div>
