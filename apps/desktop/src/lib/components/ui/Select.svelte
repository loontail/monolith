<script lang="ts" generics="V extends string">
  // One of a list that opens (design-system.md 2.10): a button with the choice on it, and a menu
  // that only picks. It opens on the choice, with arrows, Home, End and typing to find a row.
  import { DropdownMenu } from 'bits-ui';
  import { tick } from 'svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import { Plus } from './icons';
  import { menuLabel, menuPanel, menuRow } from './menu/look';
  import PickRow from './menu/PickRow.svelte';
  import { typeahead } from './menu/typeahead';
  import { fullText } from './text';
  import { tipProps } from './tip';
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
  let panel = $state<HTMLElement | null>(null);
  const find = typeahead();

  // At most eight rows, as high as the rows of this list are.
  let rowHeight = $derived(all.some((item) => item.detail) ? 57 : all.some((item) => item.leading) ? 40 : 36);

  function set(next: string): void {
    if (next === value) return;
    if (onchange) onchange(next as V);
    else value = next as V;
  }

  async function focusChoice(event: Event): Promise<void> {
    event.preventDefault();
    await tick();
    const row =
      panel?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      panel?.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])');
    (row ?? panel)?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
</script>

{#snippet row(item: Choice<V>)}
  <DropdownMenu.RadioItem
    value={item.value}
    disabled={item.disabled === true && !item.why}
    onSelect={(event) => {
      if (item.why) event.preventDefault();
    }}
  >
    {#snippet child({ props, checked })}
      <div
        {...props}
        {...item.why
          ? {
              ...tipProps({ text: item.why, side: 'right' }),
              'aria-disabled': 'true',
              'aria-description': item.why,
              'data-why': '',
            }
          : {}}
        class={menuRow({ tall: item.leading !== undefined || item.detail !== undefined })}
      >
        <PickRow icon={item.icon} leading={item.leading} detail={item.detail} {checked}>
          {item.label}
        </PickRow>
      </div>
    {/snippet}
  </DropdownMenu.RadioItem>
{/snippet}

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger disabled={disabled === true && !why}>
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
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content
      bind:ref={panel}
      align="end"
      sideOffset={4}
      collisionPadding={8}
      onOpenAutoFocus={focusChoice}
      onkeydowncapture={find}
      class={cn(
        menuPanel,
        'max-w-[min(420px,calc(100vw-16px))] min-w-[max(200px,var(--bits-dropdown-menu-anchor-width))] origin-(--bits-dropdown-menu-content-transform-origin)',
      )}
      style="max-height: min({rowHeight * 8 + 14}px, var(--bits-dropdown-menu-content-available-height))"
      data-overlay="menu"
      data-own-esc
    >
      <DropdownMenu.RadioGroup bind:value={() => value ?? '', set} aria-label={label}>
        {#if groups}
          {#each groups as group (group.label)}
            <div class={menuLabel} role="presentation">{group.label}</div>
            {#each group.items as item (item.value)}{@render row(item)}{/each}
          {/each}
        {:else}
          {#each items as item (item.value)}{@render row(item)}{/each}
        {/if}
      </DropdownMenu.RadioGroup>
      {#if add}
        <DropdownMenu.Item onSelect={() => add?.onselect()}>
          {#snippet child({ props })}
            <div {...props} class={menuRow({ add: true })}>
              <Plus size={16} class="shrink-0" />
              <span class="truncate">{add?.label}</span>
            </div>
          {/snippet}
        </DropdownMenu.Item>
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>
