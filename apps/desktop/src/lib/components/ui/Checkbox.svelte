<script lang="ts">
  // Part of an answer, or one of several (design-system.md 2.10). The whole label is the target.
  import { Checkbox, mergeProps } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { Check, Minus } from './icons';
  import Pressable from './Pressable.svelte';
  import type { CheckboxProps } from './types';

  let {
    ref = $bindable(null),
    checked = $bindable(false),
    size = 'md',
    label,
    disabled = false,
    why,
    onchange,
    class: className,
    children,
    ...rest
  }: CheckboxProps = $props();

  let marked = $derived(checked !== false);

  function set(next: boolean): void {
    if (onchange) onchange(next);
    else checked = next;
  }
</script>

<Checkbox.Root
  bind:checked={() => checked === true, set}
  bind:indeterminate={() => checked === 'mixed', () => undefined}
  disabled={disabled === true && !why}
>
  {#snippet child({ props })}
    <Pressable
      bind:ref
      aria-label={label}
      {...mergeProps(props, rest)}
      {why}
      class={cn(
        'relative hit-area inline-flex max-w-full min-w-0 items-start gap-2.5 rounded-xs text-left select-none',
        size === 'sm' ? 'text-label' : 'text-base',
        className,
      )}
    >
      <!-- As high as a line of the label, so the box stands beside the first. -->
      <span class="flex h-[1.5em] shrink-0 items-center">
        <span
          class={cn(
            'grid place-items-center border-[1.5px] transition-colors',
            size === 'sm' ? 'size-[15px] [border-radius:3px]' : 'size-[17px] rounded-xs',
            marked ? 'border-primary bg-primary text-on-primary' : 'border-line-strong',
          )}
          data-box
        >
          {#if checked === 'mixed'}
            <Minus size={size === 'sm' ? 10 : 12} class="[stroke-width:2.4]" />
          {:else if checked}
            <Check size={size === 'sm' ? 10 : 12} class="[stroke-width:2.4]" />
          {/if}
        </span>
      </span>
      {#if children}<span class="min-w-0 wrap-anywhere">{@render children()}</span>{/if}
    </Pressable>
  {/snippet}
</Checkbox.Root>
