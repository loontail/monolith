<script lang="ts">
  // Something to do with the file, in its popover: a row as a menu draws it, 2 px from the next.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { Pressable, type IconComponent } from '$lib/components/ui';

  type Props = Omit<HTMLButtonAttributes, 'children'> & { label: string; icon?: IconComponent };

  let { label, icon: Icon, ...rest }: Props = $props();
</script>

<Pressable
  {...rest}
  inset
  class="flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-sm px-2 py-[5px] text-left over:bg-hover [&+&]:mt-0.5"
>
  {#if Icon}<Icon size={16} class="shrink-0 text-muted" />{/if}
  <span class="min-w-0 truncate">{label}</span>
</Pressable>
