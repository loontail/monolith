<script lang="ts">
  // One pill that does something once (Edit, Blame of a file in the Git tab), beside the pills of
  // `Chips` and `ChipToggle`: their look, never on.
  import { chipLook } from './chip';
  import Pressable from './Pressable.svelte';
  import type { ChipButtonProps } from './types';
  import { cn } from '$lib/utils';

  let { label, class: className, ...rest }: ChipButtonProps = $props();
</script>

<Pressable {...rest} class={cn(chipLook(false), className)}>{label}</Pressable>
