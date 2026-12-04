<script lang="ts">
  // The element of a row: a button when it does something, else plain.
  import { cn } from '$lib/utils';
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import Pressable from './Pressable.svelte';

  interface Props extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'onclick' | 'class'> {
    class?: string;
    selected?: boolean;
    disabled?: boolean;
    why?: string;
    busy?: boolean;
    onclick?: (e: MouseEvent) => void;
    children: Snippet;
  }

  let {
    selected = false,
    disabled = false,
    why,
    busy = false,
    class: className,
    onclick,
    children,
    ...rest
  }: Props = $props();

  let current = $derived(selected ? ('true' as const) : undefined);
</script>

{#if onclick}
  <Pressable
    inset
    {disabled}
    {why}
    {busy}
    aria-current={current}
    class={cn('w-full text-left row-press', selected ? 'band-chosen' : 'over:bg-hover', className)}
    {onclick}
    {...rest}
  >
    {@render children()}
  </Pressable>
{:else}
  <div
    aria-current={current}
    class={cn('w-full', selected && 'bg-selected', disabled && 'disabled-ink', className)}
    {...rest}
  >
    {@render children()}
  </div>
{/if}
