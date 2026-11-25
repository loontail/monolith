<script lang="ts" generics="V extends string">
  // Small pills in a row (design-system.md 2.10): what of a thing is shown (`tabs`: Edit, Diff,
  // Blame), or how (`radio`: Unified, Split). Arrows, Home and End move and choose.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import RadioItem from './RadioItem.svelte';
  import TabRow from './TabRow.svelte';
  import type { ChipsProps, Choice } from './types';

  let {
    value = $bindable(),
    label,
    items,
    role = 'radio',
    controls,
    onchange,
    class: className,
    ...rest
  }: ChipsProps<V> = $props();

  function choose(next: V): void {
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }

  const ROW = 'flex shrink-0 gap-1.5';
  const look = (item: Choice<V>) =>
    cn(
      'relative hit-area inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-caption leading-[18px] whitespace-nowrap transition-colors select-none',
      item.value === value
        ? 'border-line-strong bg-selected text-fg forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none'
        : 'border-line text-muted over:border-line-strong over:text-fg',
    );
</script>

{#snippet words(item: Choice<V>)}
  {@const Icon = item.icon}
  {#if item.leading}{@render item.leading()}{:else if Icon}<Icon size={12} class="shrink-0" />{/if}
  {item.label}
{/snippet}

{#if role === 'tabs'}
  <TabRow
    {...rest}
    {value}
    {label}
    {items}
    {controls}
    {choose}
    {look}
    class={cn(ROW, className)}
    children={words}
  />
{:else}
  <RadioGroup.Root bind:value={() => toKey(value), (key) => choose(fromKey<V>(key))} orientation="horizontal">
    {#snippet child({ props })}
      <div aria-label={label} {...mergeProps(props, rest)} class={cn(ROW, className)}>
        {#each items as item (item.value)}
          <RadioItem value={item.value} disabled={item.disabled} why={item.why} class={look(item)}>
            {@render words(item)}
          </RadioItem>
        {/each}
      </div>
    {/snippet}
  </RadioGroup.Root>
{/if}
