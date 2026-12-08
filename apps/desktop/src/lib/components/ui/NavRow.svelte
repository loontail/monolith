<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex w-full min-w-0 items-center rounded-sm pr-2 pl-2.5 text-left row-press',
    variants: {
      size: { nav: 'h-[30px] gap-2.5', master: 'h-12 gap-[11px]', add: 'h-10 gap-[11px]' },
      tone: { fg: 'text-fg', muted: 'text-muted', faint: 'text-faint', error: 'text-error' },
      selected: {
        true: 'row-chosen text-fg',
        false: 'over:bg-hover over:text-fg',
      },
      /**
       * In a box that holds its rows in its corners (the side bar's pane): the box's radius less
       * their inset, as its place says (theme.css `nested-*`).
       */
      corner: { nested: 'rounded-nested' },
    },
    compoundVariants: [{ tone: 'error', class: 'over:text-error' }],
  });
</script>

<script lang="ts">
  // A place to go to: the rows of the side bar and of the settings menu. One that can be the chosen
  // place (it says whether it is, `selected`: New chat, Inbox, a page of Settings) is chosen as the
  // mouse's button goes down, as a tab is (`press-pick.ts`; a touch and the keys on the click), and
  // takes the keys with that press, as a button takes them from the platform's: they stay on it
  // unless what it opens takes them (New chat's composer); one that only does something (Search, Add
  // project, Settings) does it on the click, as a button does.
  // Its keys are no part of the row: its tooltip says its name and them, and a screen reader hears
  // them (`aria-keyshortcuts`). What ends it (a count) ends 8 px in, where the chats' marks and the
  // switcher's sign end.
  import { cn } from '$lib/utils';
  import CountBadge from './CountBadge.svelte';
  import CutText from './CutText.svelte';
  import { ariaKeys } from './press';
  import { pressPick } from './press-pick';
  import Pressable from './Pressable.svelte';
  import StateMark from './StateMark.svelte';
  import { tipProps } from './tip';
  import type { NavRowProps } from './types';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    icon: Icon,
    iconSize = 16,
    mark,
    leading,
    label,
    trailing,
    keys,
    count,
    selected,
    indent,
    tone = 'fg',
    corner,
    class: className,
    onclick,
    ...rest
  }: NavRowProps = $props();

  let caps = $derived(keys?.split(' '));
  /** A place that can be the chosen one is chosen on the press, which gives it the keys. */
  let handlers = $derived(selected === undefined ? { onclick } : pressPick(onclick, true));
</script>

<Pressable
  inset
  aria-current={selected ? 'page' : undefined}
  aria-keyshortcuts={ariaKeys(caps)}
  class={cn(look({ size: 'nav', tone, selected: selected === true, corner }), className)}
  style={indent === undefined ? undefined : `padding-left: ${indent}px`}
  {...caps ? tipProps({ text: label, keys: caps }) : {}}
  {...rest}
  {...handlers}
>
  {#if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if mark}
    <StateMark state={mark} class="w-3" />
  {:else if Icon}
    <Icon size={iconSize} class="shrink-0 text-muted" />
  {/if}
  <!-- With keys the row's own tooltip says the whole name. -->
  <CutText text={label} tip={!caps} class="flex-1" />
  {@render trailing?.()}
  {#if count}<CountBadge value={count} label={String(count)} />{/if}
</Pressable>
