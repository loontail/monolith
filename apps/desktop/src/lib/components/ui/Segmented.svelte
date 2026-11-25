<script lang="ts" generics="V extends string">
  // One of two or three short words, in one control (design-system.md 2.10).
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
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} {disabled} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn('inline-flex h-[30px] shrink-0 rounded-sm bg-selected p-0.5', className)}
    >
      {#each items as item (item.value)}
        {@const Icon = item.icon}
        <RadioItem
          value={item.value}
          disabled={item.disabled}
          why={item.why}
          class="inline-flex items-center gap-1.5 px-[11px] text-label leading-5 whitespace-nowrap text-muted transition-colors select-none [border-radius:5px] over:text-fg aria-checked:bg-ground aria-checked:text-fg aria-checked:ring-1 aria-checked:ring-line-strong forced-colors:aria-checked:bg-[Highlight] forced-colors:aria-checked:text-[HighlightText] forced-colors:aria-checked:forced-color-adjust-none"
        >
          {#if item.leading}{@render item.leading()}{:else if Icon}<Icon size={14} class="shrink-0" />{/if}
          {item.label}
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
