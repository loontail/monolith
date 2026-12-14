<script lang="ts">
  // A thing of a list whose page stands beside it (accounts, Git profiles, projects), or with `add`
  // the row that makes another one. With `menu` it is a row of the list that opens over a page too
  // narrow for both, drawn as every menu's row: inside the panel, the chosen one checked at the
  // right, lit by its ground alone under the pointer and under the keys; the row that adds is muted
  // until it is lit, under a line where rows stand before it (`line`). A thing of the list (it says
  // whether it is the chosen one, `selected`) is chosen as the mouse's button goes down, as a tab is
  // (`press-pick.ts`; a touch and the keys on the click); the row that adds and a menu's rows act on
  // the click.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { Check, Plus } from './icons';
  import { menuLine, menuLines, menuSecond, rowBox } from './menu/look';
  import { pressPick } from './press-pick';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import StateMark from './StateMark.svelte';
  import type { MasterRowProps } from './types';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    icon: Icon,
    iconSize = 20,
    mark,
    leading,
    label,
    detail,
    trailing,
    selected,
    add = false,
    busy = false,
    menu = false,
    line = false,
    lead,
    tone = 'fg',
    class: className,
    onclick,
    ...rest
  }: MasterRowProps = $props();

  /** A thing of the list is chosen on the press. */
  let handlers = $derived(selected === undefined || add || menu ? { onclick } : pressPick(onclick));

  const LIST_TONE = { fg: 'text-fg', error: 'text-error', faint: 'text-faint', muted: 'text-muted' };
  // A menu's frost may stand over a page, where the faintest does not read: a quiet row is muted.
  const MENU_TONE = { fg: 'text-fg', error: 'text-error', faint: 'text-muted', muted: 'text-muted' };
</script>

<!-- The list scrolls in a box of its own in the panel: the line spans that box, and the panel's padding
     too where the box takes it in (`data-menu-scroll`), so it never widens what scrolls. -->
{#if menu && add && line}<div
    class={cn(menuLine, 'mx-0 [[data-menu-scroll]_&]:-mx-[calc(var(--space-inset)-1px)]')}
    aria-hidden="true"
  ></div>{/if}
<Pressable
  inset={!menu}
  {busy}
  aria-current={selected ? 'page' : undefined}
  class={cn(
    menu
      ? [
          'flex w-full min-w-0 items-center text-left focus-visible:outline-none over:bg-hover keys:focus-visible:bg-hover',
          rowBox,
          detail && 'min-h-row-2',
          add ? 'text-muted over:text-fg keys:focus-visible:text-fg' : MENU_TONE[tone],
        ]
      : [
          'flex w-full min-w-0 items-center gap-icon rounded-sm px-2.5 text-left row-press',
          add ? 'min-h-10 text-fg' : ['min-h-row-2', LIST_TONE[tone]],
          selected ? 'row-chosen text-fg' : 'row-hover over:text-fg',
        ],
    className,
  )}
  data-menu-row={menu || undefined}
  {...rest}
  {...handlers}
>
  {#if add}
    <!-- The plus is muted, its words are the list's; in a menu the row is muted as a whole. -->
    <span
      class={cn('grid h-4 shrink-0 place-items-center', !menu && 'text-muted')}
      style:width="{lead ?? (menu ? 16 : iconSize)}px"
    >
      {#if busy}<Spinner />{:else}<Plus size={16} />{/if}
    </span>
  {:else if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if Icon}
    <Icon size={menu ? 16 : iconSize} class="shrink-0 text-muted" />
  {/if}
  <span class={menu ? menuLines : 'grid min-w-0 flex-1 leading-row'}>
    <CutText text={label} tip />
    {#if detail}<CutText
        text={detail}
        tip
        class={menu ? cn(menuSecond, 'text-muted') : cn('text-label', selected ? 'text-muted' : 'text-faint')}
      />{/if}
  </span>
  {#if busy && !add}
    <span class="grid size-4 shrink-0 place-items-center"><Spinner /></span>
  {:else if mark && mark !== 'none'}
    <StateMark state={mark} />
  {/if}
  {#if menu && selected}<Check size={16} class="shrink-0" />{/if}
  {@render trailing?.()}
</Pressable>
