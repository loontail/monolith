<script lang="ts">
  // The signs an AI account or a browser profile can show, each drawn on the mark as it would look,
  // in rows of eight. Each has a name; arrows, Home and End move and choose.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import { tipProps } from './tip';
  import type { GlyphTilesProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    mark,
    round = false,
    onchange,
    class: className,
    ...rest
  }: GlyphTilesProps = $props();

  function set(key: string): void {
    const next = fromKey<string>(key);
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn('grid w-max grid-cols-8 gap-1', className)}
      data-glyph-tiles
    >
      {#each items as item (item.value)}
        <RadioItem
          value={item.value}
          aria-label={item.label}
          {...tipProps({ text: item.label })}
          class={cn(
            'grid size-[34px] shrink-0 place-items-center border-2 transition-colors',
            round ? 'rounded-full' : 'rounded-lg',
            item.value === value
              ? 'border-fg forced-colors:border-[Highlight]'
              : 'border-transparent over:border-line-strong',
          )}
          data-glyph-tile={item.value}
        >
          {@render mark(item.value)}
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
