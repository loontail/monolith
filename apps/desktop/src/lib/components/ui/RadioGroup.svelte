<script lang="ts" generics="V extends string">
  // One of several, under each other (design-system.md 2.10): question cards, dialogs. Either
  // `items`, or `Radio`s as children.
  import { mergeProps, RadioGroup } from 'bits-ui';
  import { cn } from '$lib/utils';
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

  function set(next: string): void {
    if (onchange) onchange(next as V);
    else value = next as V;
  }
</script>

<RadioGroup.Root bind:value={() => value ?? '', set} {disabled}>
  {#snippet child({ props })}
    <div aria-label={label} {...mergeProps(props, rest)} class={cn('grid gap-2.5', className)}>
      {#if children}
        {@render children()}
      {:else}
        {#each items as item (item.value)}
          {@const Icon = item.icon}
          <Radio value={item.value} detail={item.detail} disabled={item.disabled} why={item.why}>
            <span class="inline-flex items-center gap-2">
              {#if item.leading}
                {@render item.leading()}
              {:else if Icon}
                <Icon size={14} class="shrink-0" />
              {/if}
              {item.label}
            </span>
          </Radio>
        {/each}
      {/if}
    </div>
  {/snippet}
</RadioGroup.Root>
