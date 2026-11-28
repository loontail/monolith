<script lang="ts" generics="V extends string">
  // One of two or three short words, in one control; `sm` is the compact one of a header's row of
  // pills (Unified or Split), as high as they are.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import type { SegmentedProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    disabled = false,
    size = 'md',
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
        'inline-flex shrink-0 bg-selected',
        small ? 'h-[22px] rounded-full p-px' : 'h-[30px] rounded-sm p-0.5',
        className,
      )}
    >
      {#each items as item (item.value)}
        {@const Icon = item.icon}
        <RadioItem
          value={item.value}
          disabled={item.disabled}
          why={item.why}
          class={cn(
            'inline-flex items-center gap-1.5 whitespace-nowrap text-muted transition-colors select-none over:text-fg aria-checked:bg-ground aria-checked:text-fg aria-checked:ring-1 aria-checked:ring-line-strong forced-colors:aria-checked:bg-[Highlight] forced-colors:aria-checked:text-[HighlightText] forced-colors:aria-checked:forced-color-adjust-none',
            small
              ? 'relative hit-area rounded-full px-2 text-caption leading-[18px]'
              : 'px-[11px] text-label leading-5 [border-radius:5px]',
          )}
        >
          {#if item.leading}{@render item.leading()}{:else if Icon}<Icon
              size={small ? 12 : 14}
              class="shrink-0"
            />{/if}
          {item.label}
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
