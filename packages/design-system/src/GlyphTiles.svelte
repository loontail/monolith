<script lang="ts">
  // The signs an AI account or a browser profile can show, each drawn on the mark as it would look,
  // in rows of eight; or the pictures a Git profile can show, each with its name under it (an
  // item's `caption`), one that cannot be chosen saying why. Each has a name; arrows, Home and End
  // move and choose.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from './base/utils';
  import { fromKey, toKey } from './choice';
  import CutText from './CutText.svelte';
  import RadioItem from './RadioItem.svelte';
  import { tipProps } from './tip';
  import type { GlyphTilesProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    mark,
    round = false,
    tile = 34,
    onchange,
    class: className,
    ...rest
  }: GlyphTilesProps = $props();

  /** The tiles have their names under them. */
  let named = $derived(items.some((item) => item.caption !== undefined));

  function set(key: string): void {
    const next = fromKey<string>(key);
    if (onchange) onchange(next);
    else value = next;
  }
</script>

{#snippet one(item: GlyphTilesProps['items'][number])}
  <RadioItem
    value={item.value}
    aria-label={item.label}
    why={item.why}
    {...item.why ? {} : tipProps({ text: item.label })}
    class={cn(
      'grid shrink-0 place-items-center border-2 transition-colors data-why:disabled-ink data-why:grayscale',
      tile === 42 ? 'size-[42px]' : 'size-[34px]',
      round ? 'rounded-full' : 'rounded-lg',
      item.value === value
        ? 'border-fg forced-colors:border-[Highlight]'
        : 'border-transparent over:border-line-strong',
    )}
    data-glyph-tile={item.value}
  >
    {@render mark(item.value)}
  </RadioItem>
{/snippet}

<RadioGroup.Root bind:value={() => toKey(value), set} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn(named ? 'flex flex-wrap gap-1' : 'grid w-max grid-cols-8 gap-1', className)}
      data-glyph-tiles
    >
      {#each items as item (item.value)}
        {#if named}
          <span class="grid w-16 justify-items-center gap-1">
            {@render one(item)}
            <!-- Read even under a tile that is off: it names what the tile would show. -->
            <CutText
              text={item.caption ?? ''}
              tip
              class="max-w-16 text-caption text-muted"
              aria-hidden="true"
            />
          </span>
        {:else}
          {@render one(item)}
        {/if}
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
