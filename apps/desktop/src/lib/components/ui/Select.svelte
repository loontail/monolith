<script lang="ts" generics="V extends string">
  // One of a list that opens (design-system.md 2.10): a button with the choice on it, and a menu
  // that only picks. It opens on the choice, with arrows, Home, End and typing to find a row.
  import { mergeProps } from 'bits-ui';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import * as Menu from './menu/menu';
  import { fullText } from './text';
  import type { Choice, SelectProps } from './types';

  let {
    ref = $bindable(null),
    id,
    value = $bindable(null),
    open = $bindable(false),
    label,
    items = [],
    groups,
    placeholder = '',
    tone,
    empty,
    width,
    menuWidth,
    mark,
    disabled = false,
    why,
    busy = false,
    add,
    onchange,
    class: className,
    ...rest
  }: SelectProps<V> = $props();

  /** More rows than these are scrolled to. */
  const ROWS = 8;

  let all = $derived(groups ? groups.flatMap((group) => group.items) : items);
  let current = $derived(all.find((item) => item.value === value));
  /** What the trigger shows, also in its name: a speech user says the words that are seen (WCAG 2.5.3). */
  let shown = $derived(current?.label ?? (placeholder === '' ? null : placeholder));

  function set(next: string): void {
    if (next === value) return;
    if (onchange) onchange(next as V);
    else value = next as V;
  }
</script>

{#snippet rows(of: readonly Choice<V>[])}
  {#each of as item (item.value)}
    {#snippet own()}{@render mark?.(item.value, item.detail ? 26 : 18)}{/snippet}
    <Menu.Pick
      value={item.value}
      icon={item.icon}
      leading={mark ? own : item.leading}
      detail={item.detail}
      disabled={item.disabled}
      why={item.why}
    >
      <span style:font-family={item.font}>{item.label}</span>
    </Menu.Pick>
  {/each}
{/snippet}

{#snippet shownMark()}{#if current}{@render mark?.(current.value, 18)}{/if}{/snippet}

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger id={id ?? undefined} disabled={disabled === true && !why}>
    {#snippet child({ props })}
      <Button
        bind:ref
        {...mergeProps(rest, props)}
        variant="select"
        size={width === 'full' ? 'md' : 'sm'}
        icon={current?.icon}
        leading={mark && current ? shownMark : current?.leading}
        chevron
        {why}
        {busy}
        aria-label={shown === null ? label : `${label}: ${shown}`}
        data-select
        class={cn(
          'max-w-full min-w-0 shrink gap-2',
          width !== undefined && 'justify-start',
          width === 'full' && 'w-full',
          className,
        )}
        style={typeof width === 'number' ? `width: ${width}px` : undefined}
      >
        <span
          class={cn(
            'min-w-0 truncate leading-normal',
            width !== undefined && 'flex-1 text-left',
            tone === 'attention' ? 'text-attention' : !current && 'text-faint',
          )}
          use:fullText
        >
          {current?.label ?? placeholder}
        </span>
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content
    {label}
    align="end"
    maxPicks={ROWS}
    width={menuWidth}
    class={menuWidth === undefined
      ? 'max-w-[min(420px,calc(100vw-16px))] min-w-[max(200px,var(--bits-dropdown-menu-anchor-width))]'
      : 'max-w-[calc(100vw-16px)]'}
  >
    {#if all.length === 0}
      <Menu.Empty text={empty} />
    {:else if groups}
      {#each groups as group (group.label)}
        {#if group.items.length > 0}
          <Menu.Label>{group.label}</Menu.Label>
          <Menu.Picks {value} onchange={set}>{@render rows(group.items)}</Menu.Picks>
        {/if}
      {/each}
    {:else}
      <Menu.Picks {value} {label} onchange={set}>{@render rows(items)}</Menu.Picks>
    {/if}
    {#if add}<Menu.Add onselect={add.onselect}>{add.label}</Menu.Add>{/if}
  </Menu.Content>
</Menu.Root>
