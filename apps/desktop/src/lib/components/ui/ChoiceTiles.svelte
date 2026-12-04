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
            'min-w-0 rounded-md border border-line text-left transition-colors select-none over:border-line-strong aria-checked:border-fg aria-checked:over:border-fg forced-colors:aria-checked:outline forced-colors:aria-checked:outline-2 forced-colors:aria-checked:outline-[Highlight] glass-tile',
            item.preview
              ? 'grid gap-2 px-2 pt-2 pb-2.5 glass:px-[9px] glass:pt-[9px] glass:pb-[11px]'
              : 'flex items-center gap-3 px-3 py-2.5 glass:px-[13px] glass:py-[11px]',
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
          <span class="grid min-w-0 flex-1">
            <CutText text={item.label} tip />
            {#if item.detail}
              <CutText text={item.detail} tip class="text-label leading-[1.35] text-faint" />
            {/if}
          </span>
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
