<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    slots: {
      root: 'grid min-w-0 grid-cols-[minmax(0,1fr)] content-start',
      head: 'flex items-center',
      name: 'min-w-0 truncate',
      fold: 'flex min-h-[26px] min-w-0 items-center gap-2 rounded-sm text-left',
    },
    variants: {
      density: {
        panel: { root: 'gap-[7px]', head: 'min-h-[26px] gap-2 pl-0.5' },
        page: { root: 'gap-[7px]', head: 'min-h-[30px] gap-[9px] pl-0.5' },
        settings: { root: 'gap-2', head: 'min-h-5 gap-2' },
      },
      tone: { strong: { name: 'font-semibold' }, plain: { name: 'font-normal' } },
      folds: { true: { head: 'pl-0' } },
      // What stands beside the label gives way to it: the label stays whole.
      beside: { true: { name: 'shrink-0' } },
    },
  });
</script>

<script lang="ts">
  // A label and a bordered list under it: what panels, pages and settings
  // are made of. The rows are split by a line; what belongs to the row above it is not. A card that
  // holds a bare text area is that field: its border is a field's edge and shows the focus.
  import { cn } from '$lib/utils';
  import { ChevronDown, ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import type { CardListProps } from './types';

  let {
    label,
    labelTone,
    action,
    hint,
    beside,
    note,
    fold = false,
    open = $bindable(true),
    onfold,
    mark,
    busy = false,
    density = 'panel',
    class: className,
    children,
    ...rest
  }: CardListProps = $props();

  const id = $props.id();

  let s = $derived(
    look({
      density,
      tone: labelTone ?? (density === 'settings' ? 'plain' : 'strong'),
      folds: fold,
      beside: Boolean(beside),
    }),
  );
  let Chevron = $derived(open ? ChevronDown : ChevronRight);

  function turn() {
    if (onfold) onfold(!open);
    else open = !open;
  }
</script>

<section class={cn(s.root(), className)} aria-labelledby={label ? id : undefined} {...rest}>
  {#if label}
    <div class={s.head()}>
      {#if fold}
        <Pressable
          class={s.fold()}
          aria-expanded={open}
          aria-controls={open ? `${id}-card` : undefined}
          onclick={turn}
        >
          <Chevron size={14} class="-ml-0.5 shrink-0" />
          <span {id} class={s.name()} use:fullText>{label}</span>
          {#if mark && mark !== 'none'}<StateMark state={mark} class="-ml-0.5" />{/if}
        </Pressable>
      {:else}
        <span {id} class={s.name()} use:fullText>{label}</span>
        {#if mark && mark !== 'none'}<StateMark state={mark} class="-ml-0.5" />{/if}
      {/if}
      {#if beside}<span
          class="flex min-w-0 items-center gap-1 overflow-hidden text-label whitespace-nowrap text-muted"
        >
          {@render beside()}
        </span>{/if}
      {#if busy}<Spinner />{/if}
      {#if hint || action}
        <span class="min-w-2 flex-1"></span>
        {#if hint}<span class="shrink-0 pr-[13px] text-label text-muted">{hint}</span>{/if}
        {@render action?.()}
      {/if}
    </div>
  {/if}
  {@render note?.()}
  {#if !fold || open}
    <div
      id="{id}-card"
      data-card
      class="overflow-hidden rounded-md border border-line surface-card has-[textarea[data-bare]:not(:focus)]:border-edge has-[textarea[data-bare]:focus]:border-focus [&>*+*]:border-t [&>*+[data-attached]]:border-t-0"
    >
      {@render children()}
    </div>
  {/if}
</section>
