<script lang="ts" generics="V extends string">
  // Underlined tabs of a panel (Loaded, Usage, Log). Arrows, Home and End move and switch. They stay
  // at the top while the panel scrolls under them.
  import { mergeProps, Tabs } from 'bits-ui';
  import { cn } from '$lib/utils';
  import Pressable from './Pressable.svelte';
  import type { TabsProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    controls,
    onchange,
    class: className,
    ...rest
  }: TabsProps<V> = $props();

  function set(next: string): void {
    if (onchange) onchange(next as V);
    else value = next as V;
  }
</script>

<Tabs.Root bind:value={() => value ?? '', set} class="contents">
  <Tabs.List>
    {#snippet child({ props })}
      <div
        aria-label={label}
        {...mergeProps(props, rest)}
        class={cn(
          'sticky top-0 z-sticky flex shrink-0 gap-0.5 border-b border-line surface-own px-2',
          className,
        )}
      >
        {#each items as item (item.value)}
          <Tabs.Trigger value={item.value} disabled={item.disabled === true && !item.why}>
            {#snippet child({ props: tab })}
              <!-- The focus alone chooses a tab, but not one that has a reason against it. -->
              <Pressable
                {...item.why ? { ...tab, onfocus: undefined } : tab}
                inset
                why={item.why}
                aria-controls={controls}
                class={cn(
                  'flex h-10 items-center border-b-2 px-2.5 whitespace-nowrap',
                  item.value === value ? 'border-fg text-fg' : 'border-transparent text-muted over:text-fg',
                )}
              >
                {item.label}
              </Pressable>
            {/snippet}
          </Tabs.Trigger>
        {/each}
      </div>
    {/snippet}
  </Tabs.List>
</Tabs.Root>
