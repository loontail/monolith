<script lang="ts">
  // A value that goes up and down while the menu stays open (the browser's zoom). On the row, Left
  // and Right step, and Enter puts the value back where that is offered. A row as high as a menu's,
  // its buttons 2 px from its end and edges (4 round in its 6), so their glyphs end where the keys of
  // the rows do.
  import { DropdownMenu } from 'bits-ui';
  import CutText from '../CutText.svelte';
  import { Minus, Plus } from '../icons';
  import IconButton from '../IconButton.svelte';
  import Pressable from '../Pressable.svelte';
  import type { IconComponent, MenuStepperProps } from '../types';
  import { ROW_GAP } from './look';
  import { menuOf } from './state';

  let { label, value, less, more, onless, onmore, reset, disabled = false }: MenuStepperProps = $props();

  menuOf('Stepper');

  let row = $state<HTMLElement | null>(null);

  function keydown(e: KeyboardEvent) {
    if (e.key === 'ArrowLeft') onless();
    else if (e.key === 'ArrowRight') onmore();
    else return;
    e.preventDefault();
  }

  function select(e: Event) {
    e.preventDefault();
    reset?.onselect();
  }

  /**
   * The buttons are for the mouse: a press on one is not a press on the row, and the row keeps the
   * focus, so the keys of the menu go on from it. The one that puts the value back goes with it.
   */
  const own = (run: () => void) => ({
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      row?.focus({ preventScroll: true });
      run();
    },
    onmousedown: (e: MouseEvent) => e.preventDefault(),
    onpointerdown: (e: PointerEvent) => e.stopPropagation(),
    onpointerup: (e: PointerEvent) => e.stopPropagation(),
  });
</script>

<DropdownMenu.Item {disabled} closeOnSelect={false} onSelect={select} onkeydown={keydown}>
  {#snippet child({ props })}
    <div
      {...props}
      bind:this={row}
      class={[
        'flex h-row items-center gap-0.5 rounded-sm ps-row-x pe-0.5 select-none focus-visible:outline-none [&[data-highlighted]:is(:hover,:focus-visible)]:bg-hover forced-colors:data-highlighted:outline forced-colors:data-highlighted:outline-[Highlight]',
        ROW_GAP,
        disabled && 'disabled-ink',
      ]}
      aria-label="{label} {value}"
    >
      <CutText text={label} class="flex-1" />
      {@render step(less, Minus, onless)}
      {#if reset}
        <Pressable
          class="h-control-sm w-[46px] rounded-xs text-center tabular-nums over:bg-hover"
          tabindex={-1}
          aria-label="{value}, {reset.label}"
          {disabled}
          {...own(reset.onselect)}
        >
          {value}
        </Pressable>
      {:else}
        <span class="w-[46px] text-center tabular-nums">{value}</span>
      {/if}
      {@render step(more, Plus, onmore)}
    </div>
  {/snippet}
</DropdownMenu.Item>

{#snippet step(name: string, icon: IconComponent, run: () => void)}
  <IconButton label={name} {icon} size="sm" corner="xs" tip={false} tabindex={-1} {disabled} {...own(run)} />
{/snippet}
