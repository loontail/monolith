<script lang="ts" generics="V extends string">
  // One of a list that opens (design-system.md 2.10): a button with the choice on it, and a menu
  // that only picks. It opens on the choice, with arrows, Home, End and typing to find a row.
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import * as Menu from './menu/menu';
  import { fullText } from './text';
  import type { Choice, SelectProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(null),
    open = $bindable(false),
    label,
    items = [],
    groups,
    placeholder = '',
    width,
    disabled = false,
    why,
    busy = false,
    add,
    onchange,
    class: className,
    ...rest
  }: SelectProps<V> = $props();

  let all = $derived(groups ? groups.flatMap((group) => group.items) : items);
  let current = $derived(all.find((item) => item.value === value));

  // At most eight rows, as high as the rows of this list are.
  let rowHeight = $derived(all.some((item) => item.detail) ? 57 : all.some((item) => item.leading) ? 40 : 36);

  function set(next: string): void {
    if (next === value) return;
    if (onchange) onchange(next as V);
    else value = next as V;
  }
</script>

{#snippet rows(of: readonly Choice<V>[])}
  {#each of as item (item.value)}
    <Menu.Pick
      value={item.value}
      icon={item.icon}
      leading={item.leading}
      detail={item.detail}
      disabled={item.disabled}
      why={item.why}
    >
      <span style:font-family={item.font}>{item.label}</span>
    </Menu.Pick>
  {/each}
{/snippet}

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger disabled={disabled === true && !why}>
    {#snippet child({ props })}
      <Button
        bind:ref
        {...rest}
        {...props}
        variant="outline"
        size="sm"
        icon={current?.icon}
        leading={current?.leading}
        chevron
        {why}
        {busy}
        aria-label={current ? `${label}: ${current.label}` : label}
        class={cn('max-w-full min-w-0 gap-2 font-normal', width !== undefined && 'justify-start', className)}
        style={width === undefined ? undefined : `width: ${width}px`}
      >
        <span
          class={cn(
            'min-w-0 truncate leading-normal',
            width !== undefined && 'flex-1 text-left',
            !current && 'text-faint',
          )}
          use:fullText
        >
          {current?.label ?? placeholder}
        </span>
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content
    align="end"
    maxHeight={rowHeight * 8 + 14}
    class="max-w-[min(420px,calc(100vw-16px))] min-w-[max(200px,var(--bits-dropdown-menu-anchor-width))]"
  >
    {#if groups}
      {#each groups as group (group.label)}
        <Menu.Label>{group.label}</Menu.Label>
        <Menu.Picks {value} onchange={set}>{@render rows(group.items)}</Menu.Picks>
      {/each}
    {:else}
      <Menu.Picks {value} {label} onchange={set}>{@render rows(items)}</Menu.Picks>
    {/if}
    {#if add}<Menu.Add onselect={add.onselect}>{add.label}</Menu.Add>{/if}
  </Menu.Content>
</Menu.Root>
