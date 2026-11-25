<script lang="ts" generics="V extends string">
  // One of several, under each other (design-system.md 2.10): question cards, dialogs. Either
  // `items`, or `Radio`s as children.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
  import { fromKey, toKey } from './choice';
  import Radio from './Radio.svelte';
  import type { RadioGroupProps } from './types';

  let {
    value = $bindable(null),
    label,
    items = [],
    disabled = false,
    onchange,
    class: className,
    children,
    ...rest
  }: RadioGroupProps<V> = $props();

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<RadioGroup.Root bind:value={() => toKey(value), set} {disabled}>
  {#snippet child({ props })}
    <div
      aria-label={label}
      {...mergeProps(props, rest)}
      class={cn('grid grid-cols-[minmax(0,1fr)] gap-2.5', className)}
    >
      {#if children}
        {@render children()}
      {:else}
        {#each items as item (item.value)}
          {@const Icon = item.icon}
          <Radio value={item.value} detail={item.detail} disabled={item.disabled} why={item.why}>
            <span class="flex gap-2">
              {#if item.leading || Icon}
                <span class="flex h-[1.5em] shrink-0 items-center">
                  {#if item.leading}{@render item.leading()}{:else if Icon}<Icon size={14} />{/if}
                </span>
              {/if}
              <span class="min-w-0">{item.label}</span>
            </span>
          </Radio>
        {/each}
      {/if}
    </div>
  {/snippet}
</RadioGroup.Root>
