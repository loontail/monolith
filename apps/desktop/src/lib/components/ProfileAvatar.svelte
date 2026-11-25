<script lang="ts">
  // A profile's initials on its colour (only #rrggbb from the database reaches the style). The
  // letters are never under 12 px: a small avatar has one.
  import { identityColor, initials, inkOn } from '$lib/identity';
  import { cn } from '$lib/utils';

  let {
    label,
    color,
    size = 24,
    class: className,
  }: { label: string; color: string; size?: number; class?: string } = $props();

  let background = $derived(identityColor(color));
  let letters = $derived([...initials(label)].slice(0, size < 26 ? 1 : 2).join(''));
</script>

<span
  class={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold select-none', className)}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{Math.max(12, Math.round(size * 0.42))}px"
  style:background
  style:color={inkOn(background)}
  aria-hidden="true"
  data-identity
>
  {letters}
</span>
