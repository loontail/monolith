<script lang="ts" generics="V extends string">
  // One of a few, as tiles side by side: a mark and a name, or a picture
  // over its name (Settings, Appearance). Under glass each is a card, its ring the line's lit along
  // its top, the chosen one's two pixels of the text's colour (theme.css `glass-tile`).
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import CutText from './CutText.svelte';
  import RadioItem from './RadioItem.svelte';
  import type { ChoiceTilesProps } from './types';

  let {
    value = $bindable(null),
    label,
    items,
    columns = 2,
    onchange,
    class: className,
    ...rest
  }: ChoiceTilesProps<V> = $props();

  const COLUMNS = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' } as const;
  let pictures = $derived(items.some((item) => item.preview));

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn('grid', COLUMNS[columns], pictures ? 'gap-3' : 'gap-2', className)}
    >
      {#each items as item (item.value)}
        {@const Icon = item.icon}
        <RadioItem
          value={item.value}
          disabled={item.disabled}
          why={item.why}
          class={cn(
            'min-w-0 rounded-md border border-line text-left select-none over:border-line-strong aria-checked:border-fg aria-checked:over:border-fg forced-colors:aria-checked:outline forced-colors:aria-checked:outline-2 forced-colors:aria-checked:outline-[Highlight] glass-tile',
            // Chosen but not to be changed now: its ring as dim as its words, not one that looks
            // like the focus's.
            'aria-checked:disabled:border-disabled aria-checked:aria-disabled:border-disabled forced-colors:aria-checked:disabled:outline-[GrayText] forced-colors:aria-checked:aria-disabled:outline-[GrayText]',
            // 10 px round a picture, 14 and 12 round words, from the tile's edge: under glass its
            // border goes and the padding takes the pixel.
            item.preview
              ? 'grid gap-2 p-[9px] glass:p-2.5'
              : 'flex items-center gap-3 px-[13px] py-[11px] glass:px-3.5 glass:py-3',
          )}
        >
          {#if item.preview}
            <!-- A picture: under forced colours too it shows what it is a picture of. -->
            <span
              class="block h-[92px] overflow-hidden rounded-sm border border-line"
              aria-hidden="true"
              data-picture
            >
              {@render item.preview(item.value)}
            </span>
          {:else if item.leading}
            {@render item.leading()}
          {:else if Icon}
            <Icon size={20} class="shrink-0" />
          {/if}
          <!-- Lines of whole pixels: every tile of a row as high, its edges on the pixel grid. -->
          <span class="grid min-w-0 flex-1 leading-5">
            <CutText text={item.label} tip />
            {#if item.detail}
              <CutText text={item.detail} tip class="text-label leading-[18px] text-faint" />
            {/if}
          </span>
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
