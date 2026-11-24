<script lang="ts">
  // An icon-only button: always an aria-label and a tooltip (300 ms, from the provider),
  // with the shortcut in the tooltip when there is one (R4). Extra props (e.g. a menu
  // trigger's) reach the button. Focus a closing menu hands back (no keyboard focus) opens
  // no tooltip, so it does not stay after the menu closed (ux-audit P2-10).
  import type { Tooltip as TooltipPrimitive } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { buttonVariants, type ButtonSize } from '$lib/components/ui/button/index.js';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { cn } from '$lib/utils';
  import Shortcut from './Shortcut.svelte';

  let {
    label,
    keys,
    side = 'bottom',
    size = 'icon-sm',
    class: className,
    children,
    ...rest
  }: Omit<TooltipPrimitive.TriggerProps, 'child' | 'children'> & {
    label: string;
    keys?: readonly string[];
    side?: 'top' | 'bottom' | 'left' | 'right';
    size?: ButtonSize;
    children: Snippet;
  } = $props();
</script>

<Tooltip.Root ignoreNonKeyboardFocus>
  <Tooltip.Trigger {...rest}>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        aria-label={label}
        class={cn(
          buttonVariants({ variant: 'ghost', size }),
          'aria-pressed:bg-selected aria-pressed:text-foreground',
          className,
        )}
      >
        {@render children()}
      </button>
    {/snippet}
  </Tooltip.Trigger>
  <Tooltip.Content {side}>
    <span>{label}</span>
    {#if keys}<Shortcut {keys} />{/if}
  </Tooltip.Content>
</Tooltip.Root>
