<script lang="ts">
  // A filter of Find, a row of its Filters menu, and the menu that sets it. Empty, the row is its
  // icon, its name and the chevron of a next step ("Author ›"); set, its value at its end and a ×
  // that takes it out ("Author  Kim ×"); open, it stays lit. Its menu opens as a submenu does, beside
  // the Filters menu at its left, 6 px clear of its edge (as that menu is of Find's plate), its first
  // control level with this row; where it has no room there (the calendar of Date in a narrow
  // window), it opens where the Filters menu stands, 6 px under Find's plate and over that menu,
  // which is there again once it closes.
  import type { Snippet } from 'svelte';
  import { Popover, Tip, type IconComponent } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    /** Its name, which its menu has too: "Author". */
    label: string;
    icon: IconComponent;
    /** What it is set to; '' while it is not. */
    value?: string;
    /** What it does not say itself (what it filters by, the names its value leaves out); '': none. */
    tip?: string;
    /** Its menu's width; `content`: as wide as what it holds. */
    width?: number | 'content';
    open?: boolean;
    /** The ×: the filter goes. */
    onclear?: () => void;
    /** Find's plate: where its menu opens where it has no room beside the Filters menu. */
    plate?: HTMLElement | null;
    id: string;
    children: Snippet;
  }

  let {
    label,
    icon,
    value = '',
    tip = '',
    width = 264,
    open = $bindable(false),
    onclear,
    plate = null,
    id,
    children,
  }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();

  let set = $derived(value !== '');

  /** Between the Filters menu's edge and its own, px: as between Find's plate and that menu. */
  const CLEAR = 6;
  /** From the window's edge, px: a menu's least. */
  const WINDOW_GAP = 8;
  /** Under Find's plate, px: where the Filters menu stands. */
  const UNDER = 6;

  let menu = $state<HTMLElement | null>(null);
  /** Its menu has room beside the Filters menu; else it opens over it. */
  let beside = $state(true);
  /** How far into the Filters menu its rows stand from its left (its padding and border), px. */
  let inset = $state(0);
  /** How far down its menu its first control stands (a field, else a row), px: level with this row. */
  let level = $state(0);

  $effect(() => {
    if (!open) {
      beside = true;
      return;
    }
    if (!menu) return;
    const panel = document.getElementById(uid)?.closest<HTMLElement>('[data-find-filters]');
    if (!panel) return;
    const style = getComputedStyle(panel);
    inset = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.borderLeftWidth) || 0);
    // Measured on screen, where it may still be growing in: by its scale.
    const box = menu.getBoundingClientRect();
    const first = menu.querySelector<HTMLElement>('[data-field-box], [role="option"], button');
    const scale = menu.offsetHeight > 0 ? box.height / menu.offsetHeight : 1;
    level = first && scale > 0 ? (first.getBoundingClientRect().top - box.top) / scale : 0;
    beside = menu.offsetWidth <= panel.getBoundingClientRect().left - CLEAR - WINDOW_GAP;
  });
</script>

<Popover.Root bind:open>
  <Popover.Trigger id={uid}>
    {#snippet child({ props })}
      <Tip text={tip}>
        {#snippet children({ props: hint })}
          <Popover.Action
            {...props}
            {...hint}
            {icon}
            {label}
            {value}
            more
            clear={onclear
              ? { label: t('git.find.drop', { what: label }), onclick: onclear, 'data-find-chip-clear': id }
              : undefined}
            aria-label={set ? `${label}: ${value}` : label}
            data-find-chip={id}
            data-find-set={set || undefined}
          />
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    bind:ref={menu}
    {label}
    width={width === 'content' ? undefined : width}
    side={beside ? 'left' : 'bottom'}
    align={beside ? 'start' : 'end'}
    offset={beside ? CLEAR + inset : UNDER}
    alignOffset={beside ? -level : 0}
    over={beside || !plate ? undefined : () => plate.getBoundingClientRect()}
    data-find-menu={id}
  >
    {@render children()}
  </Popover.Content>
</Popover.Root>
