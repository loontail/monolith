<script lang="ts" generics="V extends string">
  // Tabs in a row, without a look (Tabs, Chips). The arrows, Home and End move to a tab and choose
  // it, not one that has a reason against it; Space, Enter and a click choose, too. Not bits-ui's own
  // way: there any focus chooses, also the one that a closing dialog or the window gives back.
  import { mergeProps, Tabs } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { fromKey, toKey } from './choice';
  import Pressable from './Pressable.svelte';
  import type { Choice } from './types';

  interface Props extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'title' | 'role' | 'onchange'> {
    value: V | undefined;
    label: string;
    items: readonly Choice<V>[];
    controls: string | undefined;
    /** Asked with a tab that is not the chosen one. */
    choose: (value: V) => void;
    look: (item: Choice<V>) => string;
    /** The focus ring inside the tab. */
    inset?: boolean;
    children: Snippet<[Choice<V>]>;
  }

  let { value, label, items, controls, choose, look, inset = false, children, ...rest }: Props = $props();

  const usable = (item: Choice<V>) => item.disabled !== true || Boolean(item.why);
  // Tab stops at what is chosen, or at the first that can be.
  let stop = $derived(
    (items.find((item) => item.value === value && usable(item)) ?? items.find(usable))?.value,
  );

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next !== value) choose(next);
  }

  function move(event: KeyboardEvent & { currentTarget: HTMLElement }, keydown: unknown): void {
    const from = event.currentTarget;
    if (typeof keydown === 'function') keydown.call(from, event);
    const to = from.ownerDocument.activeElement;
    if (to === from || !(to instanceof HTMLElement) || to.parentElement !== from.parentElement) return;
    const item = items.find((one) => toKey(one.value) === to.dataset.value);
    if (item && !item.why) set(toKey(item.value));
  }
</script>

<Tabs.Root bind:value={() => toKey(value), set} activationMode="manual" class="contents">
  <Tabs.List>
    {#snippet child({ props })}
      <div aria-label={label} {...mergeProps(props, rest)}>
        {#each items as item (item.value)}
          <Tabs.Trigger value={toKey(item.value)} disabled={!usable(item)}>
            {#snippet child({ props: tab })}
              <Pressable
                {...tab}
                onkeydown={(event) => move(event, tab.onkeydown)}
                tabindex={item.value === stop ? 0 : -1}
                {inset}
                why={item.why}
                aria-controls={controls}
                class={look(item)}
              >
                {@render children(item)}
              </Pressable>
            {/snippet}
          </Tabs.Trigger>
        {/each}
      </div>
    {/snippet}
  </Tabs.List>
</Tabs.Root>
