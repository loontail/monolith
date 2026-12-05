<script lang="ts" generics="V extends string">
  // One of two or three short words, in one control; `sm` is the compact one of a header's row of
  // pills (Unified or Split), as high as they are; `icons` the one of a card's head that shows each
  // choice by its icon alone (List or Tree), its word in the tooltip. A segment's radius is the
  // track's less the padding it stands in. Under glass the track is a groove sunk into what it stands
  // on and the chosen segment a plate raised on it (theme.css `glass-groove`, `glass-segment`), which
  // slides from the segment chosen last to the one chosen now (`slidingPlate`); the small one's plate
  // fills the groove's height, its ring on the groove's, so the two make one line.
  // The focus of the keys is inside the segment, which touches its neighbours. A segment lower than
  // 24 px (the small one's, an icon's, one in a settings row) is pressed within 24 all the same
  // (`hit-area`). Under forced colours the chosen one is the system's highlight, or the colour of
  // what is off where it cannot be changed.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { inSettingRow } from './around';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import { slidingPlate } from './slide';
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
  // In a settings row it is 24 high and 6 round, its segments 4: the last at the row's end stands in
  // the card's corner (`SettingRow`).
  const row = inSettingRow();
  let inRow = $derived(row && !small && !icons);
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} {disabled} orientation="horizontal">
  {#snippet child({ props })}
    <div
      aria-label={label}
      data-row-control={inRow ? '' : undefined}
      {...mergeProps(props, rest)}
      class={cn(
        'relative inline-flex shrink-0 bg-control glass-groove forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[ButtonBorder] forced-colors:outline-solid',
        icons
          ? 'h-[26px] gap-0.5 rounded-md p-0.5'
          : small
            ? 'h-[22px] rounded-full p-px glass:p-0'
            : inRow
              ? 'h-6 rounded-sm p-0.5'
              : 'h-[30px] rounded-md p-0.5',
        className,
      )}
      {@attach slidingPlate}
    >
      {#each items as item (item.value)}
        {@const Icon = item.icon}
        <RadioItem
          value={item.value}
          disabled={item.disabled}
          why={item.why}
          {...icons ? { 'aria-label': item.label, ...tipProps({ text: item.label }) } : {}}
          class={cn(
            'relative inline-flex items-center gap-1.5 whitespace-nowrap text-muted transition-colors select-none over:text-fg aria-checked:bg-card aria-checked:text-fg aria-checked:inset-ring aria-checked:inset-ring-line-strong forced-colors:aria-checked:bg-[Highlight] forced-colors:aria-checked:text-[HighlightText] forced-colors:aria-checked:forced-color-adjust-none forced-colors:aria-checked:[&:is(:disabled,[data-disabled],[aria-disabled=true],[data-why])]:bg-[GrayText] forced-colors:aria-checked:[&:is(:disabled,[data-disabled],[aria-disabled=true],[data-why])]:text-[Canvas] glass-segment focus-inset',
            icons
              ? 'hit-area w-6 justify-center rounded-sm'
              : small
                ? 'hit-area rounded-full px-2 text-caption leading-[18px] glass:first:pl-[9px] glass:last:pr-[9px]'
                : cn('px-[11px] text-label leading-5', inRow ? 'hit-area rounded-xs' : 'rounded-sm'),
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
