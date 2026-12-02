<script lang="ts">
  // A button whose action is chosen in a menu beside it (the commit's Commit / Commit and push):
  // the menu only chooses, the button runs. The chevron is a button of its own, outlined, 4 px
  // away, and it opens the menu even while the action cannot run. Off, the button is an outline
  // that says what is missing in its label's place; running, it says what runs over its spinner;
  // done, it is green for a moment.
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import CutText from './CutText.svelte';
  import { Check, ChevronDown } from './icons';
  import Menu from './menu/MenuRoot.svelte';
  import MenuTrigger from './menu/MenuTrigger.svelte';
  import Pressable from './Pressable.svelte';
  import { tipProps } from './tip';
  import type { SplitButtonProps } from './types';

  let {
    ref = $bindable(null),
    open = $bindable(false),
    icon,
    label,
    note,
    off,
    offIcon,
    busy = false,
    done = false,
    tip,
    keys,
    more,
    marked = false,
    menu,
    class: className,
    ...rest
  }: SplitButtonProps = $props();

  let resting = $derived(off === undefined && !done);
  let tooltip = $derived(
    resting && !busy && tip ? tipProps({ text: tip.text, note: tip.note, keys, side: 'top' }) : {},
  );
</script>

<div class={cn('flex w-full gap-1', className)}>
  <Button
    bind:ref
    {...rest}
    {...tooltip}
    variant={resting ? 'primary' : 'outline'}
    icon={done ? Check : off !== undefined ? (offIcon ?? icon) : icon}
    {busy}
    disabled={!resting}
    class={cn(
      'min-w-0 flex-1',
      // What is missing is read, not dimmed as a disabled button's words are.
      off !== undefined && 'font-normal text-muted disabled:text-muted [&>svg]:text-faint',
      done && 'border-transparent bg-ok-soft text-ok disabled:text-ok',
    )}
  >
    <!-- The button's own tooltip says what it does; cut, the words keep their ellipsis against them. -->
    <CutText text={off ?? label} />
    {#if note && resting}<span class="shrink-0 font-normal opacity-60">{note}</span>{/if}
  </Button>
  <Menu kind="pick" bind:open>
    <MenuTrigger disabled={busy}>
      {#snippet child({ props })}
        <Pressable
          {...props}
          {...tipProps({ text: more, side: 'top' })}
          aria-label={more}
          class="relative inline-grid size-8 shrink-0 place-items-center rounded-md border border-line-strong text-fg transition-colors select-none over:bg-hover down:veil-pressed aria-expanded:border-edge aria-expanded:bg-selected disabled:text-faint"
          data-split-more
        >
          <ChevronDown size={14} />
          {#if marked}
            <span class="dot-attention absolute top-1 right-1 size-[7px] rounded-full" aria-hidden="true"
            ></span>
          {/if}
        </Pressable>
      {/snippet}
    </MenuTrigger>
    {@render menu()}
  </Menu>
</div>
