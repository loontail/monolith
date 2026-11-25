<script lang="ts" generics="V extends string">
  // Small pills in a row (design-system.md 2.10): what of a thing is shown (`tabs`: Edit, Diff,
  // Blame), or how (`radio`: Unified, Split). Arrows, Home and End move and choose.
  import { mergeProps, RadioGroup, Tabs } from 'bits-ui';
  import { cn } from '$lib/utils';
  import Pressable from './Pressable.svelte';
  import RadioItem from './RadioItem.svelte';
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

  function set(next: string): void {
    if (onchange) onchange(next as V);
    else value = next as V;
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
  <Tabs.Root bind:value={() => value ?? '', set} class="contents">
    <Tabs.List>
      {#snippet child({ props })}
        <div aria-label={label} {...mergeProps(props, rest)} class={cn(ROW, className)}>
          {#each items as item (item.value)}
            <Tabs.Trigger value={item.value} disabled={item.disabled === true && !item.why}>
              {#snippet child({ props: tab })}
                <!-- The focus alone chooses a tab, but not one that has a reason against it. -->
                <Pressable
                  {...item.why ? { ...tab, onfocus: undefined } : tab}
                  why={item.why}
                  aria-controls={controls}
                  class={look(item)}
                >
                  {@render words(item)}
                </Pressable>
              {/snippet}
            </Tabs.Trigger>
          {/each}
        </div>
      {/snippet}
    </Tabs.List>
  </Tabs.Root>
{:else}
  <RadioGroup.Root bind:value={() => value ?? '', set} orientation="horizontal">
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
