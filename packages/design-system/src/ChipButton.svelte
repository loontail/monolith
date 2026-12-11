<script lang="ts">
  // One pill that does something once (Edit, Blame of a file in the Git tab), beside the pills of
  // `Chips` and `ChipToggle`: their look; one that opens a menu (`trailing` a chevron) is on while the
  // menu is open. A filter that is set (Find's "Kim", "7 days") is one `on`, its icon (`icon`, 14)
  // before its words, and may end in a × that takes it out (`clear`): the pill is then a frame of two
  // presses, its words and the ×, which the pointer lights alone (16, round, 2 px in from the pill's
  // end); the keys reach the words only (Backspace or Delete there is the ×'s, where the caller says).
  import { chipLook } from './chip';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import Pressable from './Pressable.svelte';
  import type { ChipButtonProps } from './types';
  import { cn } from './base/utils';

  let {
    ref = $bindable(null),
    label,
    icon: Icon,
    trailing: Trailing,
    on = false,
    clear,
    class: className,
    ...rest
  }: ChipButtonProps = $props();
</script>

{#snippet words()}
  {#if Icon}<Icon size={14} class="shrink-0" />{/if}{label}{#if Trailing}<Trailing
      size={12}
      class="shrink-0"
    />{/if}
{/snippet}

{#if clear}
  {@const { label: clearLabel, onclick, ...marks } = clear}
  <span
    class={cn(
      chipLook(on),
      'gap-0 p-0 has-[>[aria-expanded=true]]:border-line-strong has-[>[aria-expanded=true]]:text-fg',
      className,
    )}
    data-chip-frame
  >
    <Pressable
      bind:ref
      {...rest}
      class="inline-flex items-center gap-1.5 self-stretch rounded-full ps-2.5 pe-1 outline-offset-0"
    >
      {@render words()}
    </Pressable>
    <IconButton
      label={clearLabel}
      icon={X}
      size="xs"
      iconSize={12}
      round
      tabindex={-1}
      {onclick}
      class="me-0.5 size-4 text-muted"
      {...marks}
    />
  </span>
{:else}
  <Pressable
    bind:ref
    {...rest}
    class={cn(
      chipLook(on),
      Trailing &&
        'gap-1 pr-2 aria-expanded:border-line-strong aria-expanded:bg-selected aria-expanded:text-fg',
      className,
    )}
  >
    {@render words()}
  </Pressable>
{/if}
