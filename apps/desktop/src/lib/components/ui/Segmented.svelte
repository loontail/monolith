<script lang="ts" generics="V extends string">
  // One of two or three short words, in one control; `sm` is the compact one of a header's row of
  // pills (Unified or Split), as high as they are; `icons` the one of a card's head that shows each
  // choice by its icon alone (List or Tree), its word in the tooltip. A segment's radius is the
  // track's less the padding it stands in.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import { tipProps } from './tip';
  import type { SegmentedProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    disabled = false,
    size = 'md',
    icons = false,
    onchange,
    class: className,
    ...rest
  }: SegmentedProps<V> = $props();

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }

  let small = $derived(size === 'sm');
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} {disabled} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn(
        'inline-flex shrink-0 bg-control',
        icons
          ? 'h-[26px] gap-0.5 rounded-sm p-0.5'
          : small
            ? 'h-[22px] rounded-full p-px'
            : 'h-[30px] rounded-sm p-0.5',
        className,
      )}
    >
      {#each items as item (item.value)}
        {@const Icon = item.icon}
        <RadioItem
          value={item.value}
          disabled={item.disabled}
          why={item.why}
          {...icons ? { 'aria-label': item.label, ...tipProps({ text: item.label }) } : {}}
          class={cn(
            'inline-flex items-center gap-1.5 whitespace-nowrap text-muted transition-colors select-none over:text-fg aria-checked:bg-card aria-checked:text-fg aria-checked:ring-1 aria-checked:ring-line-strong forced-colors:aria-checked:bg-[Highlight] forced-colors:aria-checked:text-[HighlightText] forced-colors:aria-checked:forced-color-adjust-none',
            icons
              ? 'w-6 justify-center rounded-xs'
              : small
                ? 'relative hit-area rounded-full px-2 text-caption leading-[18px]'
                : 'px-[11px] text-label leading-5 rounded-xs',
          )}
        >
          {#if item.leading}{@render item.leading()}{:else if Icon}<Icon
              size={small ? 12 : 14}
              class="shrink-0"
            />{/if}
          {#if !icons}{item.label}{/if}
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
