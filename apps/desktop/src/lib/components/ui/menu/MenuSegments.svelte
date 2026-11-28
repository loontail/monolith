<script lang="ts" generics="V extends string">
  // A row of short choices inside a menu, one of them the current one (the effort levels under the
  // models). Left and Right move along it; Up and Down leave it, and Up or Down come into it on the
  // current one (the pointer, a letter, Home and End go where they point). The one under the pointer
  // or the keys is lit as a row of a menu is; the current one keeps its own ground, tinted under the
  // keys (the pointer shows itself). The line under it says what that one does, else the current one.
  // One that cannot be had stays in the row, faded, and says why; with `why` the whole row is so. A
  // pick closes the menu, as a pick does.
  import { DropdownMenu, mergeProps } from 'bits-ui';
  import { fromKey, toKey } from '../choice';
  import { tipProps } from '../tip';
  import type { MenuSegmentsProps } from '../types';
  import { menuOf } from './state';

  let { value, label, items, hint, why, onchange }: MenuSegmentsProps<V> = $props();

  const menu = menuOf('Segments');
  const labelledby = menu.label;
  menu.label = undefined;

  let row = $state<HTMLElement | null>(null);
  /** The one under the pointer, else the one the keys are at. */
  let pointed = $state<V | null>(null);
  let keyed = $state<V | null>(null);
  let described = $derived(pointed ?? keyed ?? value);

  function set(key: string): void {
    const next = fromKey<V>(key);
    if (next !== value) onchange(next);
  }

  /** Every item of the menu that the keys can reach, in its order. */
  function reachable(): HTMLElement[] {
    const panel = row?.closest<HTMLElement>('[role="menu"]');
    return panel ? [...panel.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([data-disabled])')] : [];
  }

  function keydown(e: KeyboardEvent): void {
    if (!row) return;
    const own = [...row.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const at = own.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    let to: HTMLElement | undefined;
    if (e.key === 'ArrowLeft') to = own[Math.max(0, at - 1)];
    else if (e.key === 'ArrowRight') to = own[Math.min(own.length - 1, at + 1)];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // Out of the row, to the item before or after it.
      const all = reachable();
      const outside = all.filter((el) => !row?.contains(el));
      to =
        e.key === 'ArrowUp'
          ? outside.findLast((el) => all.indexOf(el) < all.indexOf(own[0] as HTMLElement))
          : outside.find((el) => all.indexOf(el) > all.indexOf(own.at(-1) as HTMLElement));
      if (!to) {
        e.preventDefault();
        return;
      }
    } else return;
    e.preventDefault();
    to?.focus({ preventScroll: true });
  }

  /**
   * Up or Down was pressed outside the row, this moment: the focus they move into it goes to the
   * current one. The menu moves the focus while the key is handled, so the mark lasts no longer.
   */
  let stepping = false;
  $effect(() => {
    const panel = row?.closest<HTMLElement>('[role="menu"]');
    if (!panel) return;
    const note = (e: KeyboardEvent): void => {
      stepping = (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !row?.contains(e.target as Node);
      if (stepping) setTimeout(() => (stepping = false));
    };
    panel.addEventListener('keydown', note, true);
    return () => panel.removeEventListener('keydown', note, true);
  });

  /** Up or Down come into the row on the current one. */
  function focusin(e: FocusEvent): void {
    if (!stepping || !row) return;
    stepping = false;
    const from = e.relatedTarget;
    if (from instanceof Node && row.contains(from)) return;
    const current = row.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    if (current && current !== e.target) current.focus({ preventScroll: true });
  }

  /** What a level says of itself: why it cannot be had, else what it does. */
  function reason(off: string | undefined, of: V): Record<string, string> {
    if (off) {
      return {
        // The line under the row says it; without one, its tooltip.
        ...(hint ? {} : tipProps({ text: off, side: 'bottom' })),
        'aria-description': off,
        'aria-disabled': 'true',
        'data-why': '',
      };
    }
    return hint ? { 'aria-description': hint(of) } : {};
  }
</script>

<DropdownMenu.RadioGroup value={toKey(value)} onValueChange={set}>
  {#snippet child({ props })}
    <div
      {...props}
      bind:this={row}
      aria-label={label}
      aria-labelledby={label ? undefined : labelledby}
      class="mx-1 mt-0.5 flex shrink-0 gap-px rounded-md bg-ground p-0.5"
      data-menu-segments
      onkeydown={keydown}
      onfocusin={focusin}
      onfocusout={() => (keyed = null)}
      onpointerleave={() => (pointed = null)}
    >
      {#each items as item (item.value)}
        <DropdownMenu.RadioItem
          value={toKey(item.value)}
          textValue={item.label}
          onSelect={(e: Event) => {
            if (why || item.why) e.preventDefault();
          }}
        >
          {#snippet child({ props: itemProps })}
            {@const own = mergeProps(itemProps, {
              onpointerenter: () => (pointed = item.value),
              onfocus: () => (keyed = item.value),
            })}
            <div
              {...own}
              {...reason(why ?? item.why, item.value)}
              class="grid h-7 min-w-0 flex-auto place-items-center rounded-sm px-[7px] text-label whitespace-nowrap text-muted transition-colors focus-visible:outline-none aria-checked:bg-selected aria-checked:text-fg aria-checked:inset-ring aria-checked:inset-ring-line-strong data-why:text-faint data-why:opacity-55 [&[data-highlighted]:not([aria-checked=true]):is(:hover,:focus-visible)]:bg-hover [&[data-highlighted]:not([aria-checked=true]):is(:hover,:focus-visible)]:text-fg [&[aria-checked=true][data-highlighted]:focus-visible]:veil-hover forced-colors:aria-checked:outline forced-colors:aria-checked:outline-[Highlight] forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]"
            >
              {item.label}
            </div>
          {/snippet}
        </DropdownMenu.RadioItem>
      {/each}
    </div>
  {/snippet}
</DropdownMenu.RadioGroup>
{#if hint}
  <div
    class="min-h-[calc(3em+12px)] px-2.5 pt-2 pb-1 text-label text-muted"
    aria-hidden="true"
    data-segments-hint
  >
    {why ?? hint(described)}
  </div>
{/if}
