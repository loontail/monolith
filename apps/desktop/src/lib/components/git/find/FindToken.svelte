<script lang="ts">
  // A filter of Find as a chip before the words of its field: its icon and what it is set to ("Kim",
  // "7 days"), on, and a × that takes it out; its menu opens under it, at it, 6 px clear of the
  // head's line (the authors with a field of their own, the days, the branches). While its menu opens
  // from `date:`'s Pick days before a time is set it is its name and a chevron, and goes with the
  // menu where nothing was set. Backspace or Delete on it is its ×.
  import type { Snippet } from 'svelte';
  import { ChipButton, Popover, Tip, type IconComponent } from '@monolith/design-system';
  import { ChevronDown } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    id: string;
    /** Its name, which its menu has too: "Author". */
    label: string;
    icon: IconComponent;
    /** What it is set to; '' while it is not. */
    value: string;
    /** What it does not say itself (the names "Kim +2" leaves out); '': none. */
    tip?: string;
    /** Its menu's width; `content`: as wide as what it holds. */
    width?: number | 'content';
    open?: boolean;
    /** The ×, Backspace and Delete: the filter goes. */
    onclear: () => void;
    /** The head it stands in: its menu opens under the head's line. */
    head?: HTMLElement | null;
    children: Snippet;
  }

  let {
    id,
    label,
    icon,
    value,
    tip = '',
    width = 264,
    open = $bindable(false),
    onclear,
    head = null,
    children,
  }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();

  /** Under the head, from the chip's left: the chip's width and the head's height. */
  function place(): DOMRect {
    const chip = document.getElementById(uid)?.getBoundingClientRect() ?? new DOMRect();
    const bar = head?.getBoundingClientRect();
    return bar ? new DOMRect(chip.left, bar.top, chip.width, bar.height) : chip;
  }

  let set = $derived(value !== '');

  function onkeydown(event: KeyboardEvent) {
    if (!set || (event.key !== 'Backspace' && event.key !== 'Delete')) return;
    event.preventDefault();
    onclear();
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger id={uid}>
    {#snippet child({ props })}
      <Tip text={tip}>
        {#snippet children({ props: hint })}
          <ChipButton
            {...props}
            {...hint}
            {icon}
            label={set ? value : label}
            on={set}
            trailing={set ? undefined : ChevronDown}
            clear={set
              ? { label: t('git.find.drop', { what: label }), onclick: onclear, 'data-find-chip-clear': id }
              : undefined}
            aria-label={set ? `${label}: ${value}` : label}
            {onkeydown}
            data-find-chip={id}
            data-find-set={set || undefined}
          />
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    {label}
    width={width === 'content' ? undefined : width}
    side="bottom"
    align="start"
    over={place}
    data-find-menu={id}
  >
    {@render children()}
  </Popover.Content>
</Popover.Root>
