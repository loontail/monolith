<script lang="ts" generics="V extends string">
  // One of a list that opens (design-system.md 2.10): a button with the choice on it, and a menu
  // that only picks. It opens on the choice, with arrows, Home, End and typing to find a row.
  import { DropdownMenu, mergeProps } from 'bits-ui';
  import { tick } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import { fromKey, toKey } from './choice';
  import { Plus } from './icons';
  import { menuLabel, menuPanel, menuRow } from './menu/look';
  import PickRow from './menu/PickRow.svelte';
  import { typeahead } from './menu/typeahead';
  import { isHeld } from './press';
  import { fullText } from './text';
  import { tipProps } from './tip';
  import type { Choice, SelectProps } from './types';

  const uid = $props.id();

  let {
    ref = $bindable(null),
    id,
    value = $bindable(null),
    open = $bindable(false),
    label,
    items = [],
    groups,
    placeholder = '',
    empty,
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

  /** More rows than these are scrolled to. */
  const ROWS = 8;
  /** How high the menu is at most, where it has more: the rows of a list are not all of a height. */
  let height = $state<number>();

  /** The height of a menu that ends with the last of its first rows; undefined when it has no more. */
  function heightOf(menu: HTMLElement): number | undefined {
    const rows = menu.querySelectorAll('[role="menuitemradio"]');
    const last = rows[ROWS - 1];
    if (!last || rows.length === ROWS) return undefined;
    const box = menu.getBoundingClientRect();
    // It grows in, so for a moment it is drawn smaller than it is.
    const drawn = box.height / menu.offsetHeight;
    const end = (last.getBoundingClientRect().bottom - box.top) / drawn + menu.scrollTop;
    const { paddingBottom, borderBottomWidth } = getComputedStyle(menu);
    return Math.round(end + parseFloat(paddingBottom) + parseFloat(borderBottomWidth)) || undefined;
  }

  $effect(() => {
    const menu = panel;
    void all;
    if (!menu) return;
    const frame = requestAnimationFrame(() => (height = heightOf(menu)));
    return () => cancelAnimationFrame(frame);
  });

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next === value) return;
    if (onchange) onchange(next);
    else value = next;
  }

  /** The focus goes to the choice, and the choice into the middle of what is seen of the list. */
  async function goToChoice(): Promise<void> {
    if (!open || !panel) return;
    height = heightOf(panel);
    await tick();
    const row =
      panel.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      panel.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])');
    (row ?? panel).focus({ preventScroll: true });
    if (!row) return;
    // Only the menu scrolls, not what is under it.
    const [box, at] = [panel.getBoundingClientRect(), row.getBoundingClientRect()];
    panel.scrollTop += at.top + at.height / 2 - (box.top + box.height / 2);
  }

  /** In the next frame it has its place and its height, and the press that opened it is over. */
  function onOpenAutoFocus(event: Event): void {
    event.preventDefault();
    requestAnimationFrame(() => void goToChoice());
  }

  /** A press outside, also on the button, closes the menu and leaves the focus nowhere. */
  function onCloseAutoFocus(): void {
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!open && (at === null || at === document.body)) ref?.focus({ preventScroll: true });
    });
  }

  /** A key that is held down opens the menu; it does not go on to press a row. */
  function onkeydowncapture(event: KeyboardEvent): void {
    if (!isHeld(event)) return find(event);
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#snippet row(item: Choice<V>)}
  <DropdownMenu.RadioItem
    value={toKey(item.value)}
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
  <DropdownMenu.Trigger id={id ?? uid} disabled={disabled === true && !why}>
    {#snippet child({ props })}
      <Button
        bind:ref
        {...mergeProps(rest, props)}
        variant="outline"
        size="sm"
        icon={current?.icon}
        leading={current?.leading}
        chevron
        {why}
        {busy}
        aria-label={current ? `${label}: ${current.label}` : label}
        class={cn(
          'max-w-full min-w-0 shrink gap-2 font-normal',
          width !== undefined && 'justify-start',
          className,
        )}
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
      {onOpenAutoFocus}
      {onCloseAutoFocus}
      {onkeydowncapture}
      class={cn(
        menuPanel,
        'max-w-[min(420px,calc(100vw-16px))] min-w-[max(200px,var(--bits-dropdown-menu-anchor-width))] origin-(--bits-dropdown-menu-content-transform-origin)',
      )}
      style="max-height: min({height === undefined
        ? ''
        : `${height}px, `}60vh, var(--bits-dropdown-menu-content-available-height))"
      data-overlay="menu"
      data-own-esc
    >
      {#if all.length > 0}
        <DropdownMenu.RadioGroup bind:value={() => toKey(value), set} aria-label={label}>
          {#if groups}
            {#each groups as group (group.label)}
              {#if group.items.length > 0}
                <div class={menuLabel} role="presentation">{group.label}</div>
                {#each group.items as item (item.value)}{@render row(item)}{/each}
              {/if}
            {/each}
          {:else}
            {#each items as item (item.value)}{@render row(item)}{/each}
          {/if}
        </DropdownMenu.RadioGroup>
      {:else}
        <!-- Reached, so that it is read out; there is nothing to press. -->
        <DropdownMenu.Item onSelect={(event) => event.preventDefault()}>
          {#snippet child({ props })}
            <div
              {...props}
              aria-disabled="true"
              class={cn(menuRow(), 'wrap-anywhere text-muted data-highlighted:bg-transparent')}
            >
              <span class="min-w-0">{empty ?? i18n.t('ui.nothingToChoose')}</span>
            </div>
          {/snippet}
        </DropdownMenu.Item>
      {/if}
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
