<script lang="ts">
  // Something to do with the file, in its popover.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { Pressable, type IconComponent } from '$lib/components/ui';

  type Props = Omit<HTMLButtonAttributes, 'children'> & { label: string; icon?: IconComponent };

  let { label, icon: Icon, ...rest }: Props = $props();
</script>

<Pressable
  {...rest}
  inset
  class="flex min-h-9 w-full min-w-0 items-center gap-[11px] rounded-sm px-2.5 py-1.5 text-left over:bg-hover"
>
  {#if Icon}<Icon size={16} class="shrink-0 text-muted" />{/if}
  <span class="min-w-0 truncate">{label}</span>
</Pressable>
