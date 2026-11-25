<script lang="ts" generics="V extends string">
  // Small pills in a row (design-system.md 2.10): what of a thing is shown (`tabs`: Edit, Diff,
  // Blame), or how (`radio`: Unified, Split). Arrows, Home and End move and choose.
  import { mergeProps, RadioGroup, Tabs } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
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

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (onchange) onchange(next);
    else value = next;
  }

  // Tab stops at what is chosen, or at the first that can be.
  const usable = (item: Choice<V>) => item.disabled !== true || Boolean(item.why);
  let stop = $derived(
    (items.find((item) => item.value === value && usable(item)) ?? items.find(usable))?.value,
  );

  /**
   * The arrows, Home and End choose the tab they move to, not one that has a reason against it.
   * Not bits-ui's own way: there any focus chooses, also the window's when it comes back.
   */
  function move(event: KeyboardEvent & { currentTarget: HTMLElement }, keydown: unknown): void {
    const from = event.currentTarget;
    if (typeof keydown === 'function') keydown.call(from, event);
    const to = from.ownerDocument.activeElement;
    if (to === from || !(to instanceof HTMLElement) || to.parentElement !== from.parentElement) return;
    const item = items.find((one) => toKey(one.value) === to.dataset.value);
    if (item && !item.why && item.value !== value) set(toKey(item.value));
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
  <Tabs.Root bind:value={() => toKey(value), set} activationMode="manual" class="contents">
    <Tabs.List>
      {#snippet child({ props })}
        <div aria-label={label} {...mergeProps(props, rest)} class={cn(ROW, className)}>
          {#each items as item (item.value)}
            <Tabs.Trigger value={toKey(item.value)} disabled={!usable(item)}>
              {#snippet child({ props: tab })}
                <Pressable
                  {...tab}
                  onkeydown={(event) => move(event, tab.onkeydown)}
                  tabindex={item.value === stop ? 0 : -1}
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
  <RadioGroup.Root bind:value={() => toKey(value), set} orientation="horizontal">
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
