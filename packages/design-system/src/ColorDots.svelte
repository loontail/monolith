<script lang="ts">
  // One of a few colours, in a row: a browser profile's. They are data, not theme, so each has a name.
  // Arrows, Home and End move and choose.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { safeColor } from './base/identity';
  import { cn } from './base/utils';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import { tipProps } from './tip';
  import type { ColorDotsProps } from './types';

  let { value = $bindable(), label, items, onchange, class: className, ...rest }: ColorDotsProps = $props();

  function set(key: string): void {
    const next = fromKey<string>(key);
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} orientation="horizontal">
  {#snippet child({ props })}
    <div aria-label={label} {...mergeProps(props, rest)} class={cn('flex flex-wrap gap-0.5', className)}>
      {#each items as item (item.value)}
        <RadioItem
          value={item.value}
          aria-label={item.label}
          {...tipProps({ text: item.label })}
          class={cn(
            'grid size-control-sm shrink-0 place-items-center rounded-full border-2 transition-colors',
            item.value === value
              ? 'border-fg forced-colors:border-[Highlight]'
              : 'border-transparent over:border-line-strong',
          )}
        >
          <span
            class="size-4 rounded-full forced-colors:forced-color-adjust-none"
            style:background={safeColor(item.value, 'var(--line-strong)')}
          ></span>
        </RadioItem>
      {/each}
    </div>
  {/snippet}
</RadioGroup.Root>
