<script lang="ts">
  // A profile's initials on its colour (only #rrggbb from the database reaches the style).
  import { initials, inkOn, safeColor } from '$lib/chats';
  import { cn } from '$lib/utils';

  let {
    label,
    color,
    size = 24,
    class: className,
  }: { label: string; color: string; size?: number; class?: string } = $props();

  let background = $derived(safeColor(color, '#525252'));
</script>

<span
  class={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold select-none', className)}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{Math.round(size * 0.42)}px"
  style:background
  style:color={inkOn(background)}
  aria-hidden="true"
>
  {initials(label)}
</span>
