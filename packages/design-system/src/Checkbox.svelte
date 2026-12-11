<script lang="ts">
  // Part of an answer, or one of several. The whole label is the target. Under glass the box is a well
  // ringed by a control's edge while it is off and a bead of ink while it is on (theme.css
  // `glass-well`, `glass-bead`); its 1.5 px border goes for the 1 px ring, the well's shade gives the
  // weight back.
  import { Checkbox, mergeProps } from 'bits-ui';
  import { cn } from './base/utils';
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
        'group/box relative hit-area inline-flex max-w-full min-w-0 items-start gap-2.5 rounded-xs text-left select-none',
        size === 'sm' ? 'text-label' : 'text-base',
        className,
      )}
    >
      <!-- As high as a line of the label, so the box stands beside the first. -->
      <span class="flex h-[1.5em] shrink-0 items-center">
        <span
          class={cn(
            'grid place-items-center border-[1.5px] transition-colors',
            size === 'sm' ? 'size-check rounded-2xs' : 'size-check-md rounded-xs',
            marked
              ? 'border-primary bg-primary text-on-primary glass-bead group-hover/box:bg-primary-hover group-disabled/box:text-disabled group-data-why/box:text-disabled'
              : 'border-edge glass-well',
          )}
          data-box
        >
          {#if checked === 'mixed'}
            <Minus size={size === 'sm' ? 10 : 12} class="[stroke-width:1.5px]" />
          {:else if checked}
            <Check size={size === 'sm' ? 10 : 12} class="[stroke-width:1.5px]" />
          {/if}
        </span>
      </span>
      {#if children}<span class="min-w-0 wrap-anywhere">{@render children()}</span>{/if}
    </Pressable>
  {/snippet}
</Checkbox.Root>
