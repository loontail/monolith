<script lang="ts">
  // A row of a popover that does something (not a menu's item: its click is its own), drawn as a
  // menu's row: 2 px from the next, lit by its ground alone under the pointer and under the keys,
  // shaded at once while it is pressed (the × of one that can be cleared is a press of its own).
  // Forced colours keep the ring. At its end, as a menu's row has them: what it is set to (`value`,
  // in the text's colour, cut before its name is), else the chevron of a next step that opens beside
  // it (`more`, how many that holds before it: `count`), or its switch (`on`: a toggle,
  // `aria-pressed`). A row that can be set may end in a
  // × that takes it out while it is (`clear`): the row and the × are lit as one, the row's ground
  // standing under both (its frame's: the row's own element stays the same as the × comes and goes,
  // and keeps the focus), the × only its glyph brighter under the pointer, its 20 px centred as far
  // in from the row's end as the 16 px icon is from its start (8 px in, as the row's end is: its
  // corner the scale's least).
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { ChevronRight, X } from './icons';
  import IconButton from './IconButton.svelte';
  import { menuRow, rowPressed } from './menu/look';
  import Pressable from './Pressable.svelte';
  import SwitchMark from './SwitchMark.svelte';
  import type { PopoverActionProps } from './types';

  let { label, icon: Icon, value, more = false, count, on, clear, ...rest }: PopoverActionProps = $props();

  const LIT = 'over:bg-hover keys:focus-visible:bg-hover';
  /** Its words keep their width beside a value; else they take the row and are cut. */
  let set = $derived(value !== undefined && value !== '');
</script>

{#snippet body()}
  {#if Icon}<Icon size={16} class="shrink-0 text-muted" />{/if}
  <CutText text={label} tip class={set ? 'shrink-0' : 'flex-1'} />
  {#if set}
    <CutText text={value ?? ''} tip class="ml-auto min-w-0 font-medium" data-row-value />
  {:else if more}
    {#if count}<span class="shrink-0 text-label text-muted tabular-nums" data-row-count>{count}</span>{/if}
    <ChevronRight size={14} class="shrink-0 text-faint" />
  {/if}
  {#if on !== undefined}<SwitchMark {on} />{/if}
{/snippet}

{#if clear}
  {@const { label: clearLabel, onclick, ...marks } = clear}
  <!-- The row's ground is the frame's: under the pointer or the keys anywhere on it, the × too, and
       while its own popover is open. The keys' ring is its words' part's, the × being a stop of its
       own. -->
  <div
    class={cn(
      menuRow(),
      'gap-0 p-0 pe-row-end over:bg-hover keys:has-[:focus-visible]:bg-hover has-[>[data-state=open]]:bg-hover',
    )}
  >
    <Pressable
      {...rest}
      pressed={on}
      class={cn(
        'flex min-w-0 flex-1 items-center gap-icon self-stretch rounded-sm py-0.5 ps-row-x text-left focus-inset',
        set && 'pe-1.5',
        rowPressed.button,
      )}
    >
      {@render body()}
    </Pressable>
    {#if set}
      <IconButton
        label={clearLabel}
        icon={X}
        size="xs"
        iconSize={16}
        corner="2xs"
        {onclick}
        class="over:bg-transparent"
        {...marks}
      />
    {/if}
  </div>
{:else}
  <Pressable {...rest} pressed={on} class={cn(menuRow(), 'min-w-0', LIT, rowPressed.button)}>
    {@render body()}
  </Pressable>
{/if}
