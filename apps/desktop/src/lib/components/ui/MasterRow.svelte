<script lang="ts">
  // A thing of a list whose page stands beside it (accounts, Git profiles, projects), or with `add`
  // the row that makes another one. With `menu` it is a row of the list that opens over a page too
  // narrow for both, drawn as every menu's row: inside the panel, the chosen one checked at the
  // right, lit by its ground alone under the pointer and under the keys; the row that adds is muted
  // until it is lit, under a line where rows stand before it (`line`).
  import { cn } from '$lib/utils';
  import { Check, Plus } from './icons';
  import { menuLine, menuLines, menuSecond, rowBox } from './menu/look';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import type { MasterRowProps } from './types';

  let {
    icon: Icon,
    iconSize = 20,
    mark,
    leading,
    label,
    detail,
    trailing,
    selected = false,
    add = false,
    busy = false,
    menu = false,
    line = false,
    tone = 'nav',
    class: className,
    ...rest
  }: MasterRowProps = $props();

  const LIST_TONE = { nav: 'text-nav', error: 'text-error', faint: 'text-faint', muted: 'text-muted' };
  const MENU_TONE = { nav: 'text-fg', error: 'text-error', faint: 'text-faint', muted: 'text-muted' };
</script>

{#if menu && add && line}<div class={menuLine} aria-hidden="true"></div>{/if}
<Pressable
  inset={!menu}
  {busy}
  aria-current={selected ? 'page' : undefined}
  class={cn(
    menu
      ? [
          'flex w-full min-w-0 items-center text-left focus-visible:outline-none over:bg-hover keys:focus-visible:bg-hover',
          rowBox,
          detail && 'py-[7px]',
          add ? 'text-muted over:text-fg keys:focus-visible:text-fg' : MENU_TONE[tone],
        ]
      : [
          'flex w-full min-w-0 items-center gap-[11px] rounded-sm px-2.5 text-left',
          add ? 'h-10 text-nav' : ['h-12', LIST_TONE[tone]],
          selected ? 'bg-selected text-fg' : 'over:bg-hover over:text-fg',
        ],
    className,
  )}
  {...rest}
>
  {#if add}
    <!-- The plus is muted, its words are the list's; in a menu the row is muted as a whole. -->
    <span class={cn('grid shrink-0 place-items-center', menu ? 'size-4' : 'size-[18px] text-muted')}>
      {#if busy}<Spinner />{:else}<Plus size={menu ? 16 : 18} />{/if}
    </span>
  {:else if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if Icon}
    <Icon size={menu ? 16 : iconSize} class="shrink-0 text-muted" />
  {/if}
  <span class={menu ? menuLines : 'grid min-w-0 flex-1 leading-[1.35]'}>
    <span class="truncate" use:fullText>{label}</span>
    {#if detail}<span
        class={cn('truncate', menu ? [menuSecond, 'text-muted'] : 'text-label text-faint')}
        use:fullText
      >
        {detail}
      </span>{/if}
  </span>
  {#if busy && !add}
    <span class="grid size-4 shrink-0 place-items-center"><Spinner /></span>
  {:else if mark && mark !== 'none'}
    <StateMark state={mark} />
  {/if}
  {#if menu && selected}<Check size={16} class="shrink-0" />{/if}
  {@render trailing?.()}
</Pressable>
