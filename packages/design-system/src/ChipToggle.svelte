<script lang="ts">
  // One pill that switches something on and off, beside others of its kind (Replace, Filter,
  // Context of find in files): the look of `Chips`, `aria-pressed`.
  import { mergeProps } from 'bits-ui';
  import { chipLook } from './chip';
  import Pressable from './Pressable.svelte';
  import { tipProps } from './tip';
  import type { ChipToggleProps } from './types';
  import { cn } from './base/utils';

  let { pressed = false, label, keys, onchange, class: className, ...rest }: ChipToggleProps = $props();
</script>

<Pressable
  {pressed}
  {...keys ? tipProps({ text: label, keys }) : {}}
  {...mergeProps(rest, { onclick: () => onchange?.(!pressed) })}
  class={cn(chipLook(pressed), className)}
>
  {label}
</Pressable>
