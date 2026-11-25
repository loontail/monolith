<script lang="ts">
  // The icon button of the views from before the redesign: the new one's look and tooltip around an
  // icon given as children. New code takes `IconButton` from $lib/components/ui (DS-4 removes this).
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { Pressable } from '$lib/components/ui';
  import { iconButton } from '$lib/components/ui/IconButton.svelte';
  import { ariaKeys } from '$lib/components/ui/press';
  import { tipProps } from '$lib/components/ui/tip';
  import { cn } from '$lib/utils';

  let {
    label,
    keys,
    side = 'bottom',
    size = 'icon-sm',
    class: className,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'children' | 'title'> & {
    label: string;
    keys?: readonly string[];
    side?: 'top' | 'bottom' | 'left' | 'right';
    size?: 'icon' | 'icon-sm' | 'icon-xs';
    children: Snippet;
  } = $props();

  const SIZES = { icon: 'lg', 'icon-sm': 'md', 'icon-xs': 'sm' } as const;
</script>

<Pressable
  aria-keyshortcuts={ariaKeys(keys)}
  {...tipProps({ text: label, keys, side })}
  {...rest}
  aria-label={label}
  class={cn(
    iconButton({ size: SIZES[size] }),
    "aria-pressed:bg-selected aria-pressed:text-fg [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    size === 'icon-xs' && "[&_svg:not([class*='size-'])]:size-3.5",
    className,
  )}
>
  {@render children()}
</Pressable>
