<script lang="ts" module>
  import type { TreeRowProps } from './types';

  const NAME: Readonly<Record<NonNullable<TreeRowProps['status']>, string>> = {
    M: 'text-change-mod',
    T: 'text-change-mod',
    R: 'text-change-mod',
    C: 'text-change-mod',
    A: 'text-change-add',
    '?': 'text-change-add',
    D: 'text-change-del',
    '!': 'text-error',
  };
</script>

<script lang="ts">
  // A folder or a file of a tree. The tree has the keys; a row is pressed with the mouse. Its icon
  // is the one of its name's type (a folder's open one while open), unless it is given one. A row of
  // a tree in a card is flush with the card, a selected one a band across it, not a box inside. While
  // something is dragged over the tree, the folder it would drop into is ringed, what is inside that
  // folder tinted, and what is dragged dimmed.
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { ChevronRight, FileTypeIcon } from './icons';
  import Spinner from './Spinner.svelte';
  import StatusLetter from './StatusLetter.svelte';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    depth,
    kind,
    open = false,
    name,
    status = null,
    plain = false,
    flush = false,
    inset = 8,
    selected = false,
    focused = false,
    ignored = false,
    dirty = false,
    busy = false,
    drop = null,
    icon,
    edit,
    trailing,
    class: className,
    ...rest
  }: TreeRowProps = $props();

  const t = i18n.t;

  let folder = $derived(kind === 'folder');
  let Icon = $derived(icon);
  let color = $derived(
    status && !plain ? NAME[status] : ignored ? (selected ? 'text-muted' : 'text-faint') : 'text-fg',
  );
  let marks = $derived(ignored ? 'text-faint' : 'text-fg');
</script>

<div
  role="treeitem"
  tabindex="-1"
  aria-level={depth + 1}
  aria-expanded={folder ? open : undefined}
  aria-selected={selected}
  data-kind={kind}
  data-drop={drop ?? undefined}
  class={cn(
    'focus-inset flex min-h-row-tree min-w-0 items-center gap-icon text-row select-none row-press',
    flush ? 'pr-3.5' : inset === 10 ? 'rounded-sm pr-2.5' : 'rounded-sm pr-2',
    selected ? (flush ? 'band-chosen' : 'row-chosen') : 'row-hover',
    !selected && drop === 'inside' && 'bg-hover',
    drop === 'target' && 'ring-1 ring-edge ring-inset',
    drop === 'moving' && 'opacity-50',
    focused && 'focus-cursor',
    // Named here, it stands over the rows after it, so what the box says under it (NameBox) is seen
    // and pressed there: a plate is a stacking context of its own (theme.css).
    edit && 'relative z-over',
    color,
    className,
  )}
  style="padding-left: {inset + 15 * depth}px"
  {...rest}
>
  <!-- The chevron and the icon in the row's own colour, not in its status's. -->
  <span class={cn('grid w-3.5 shrink-0 place-items-center', marks)}>
    {#if busy}<Spinner />{:else if folder}<ChevronRight
        size={14}
        class="chevron-turn"
        data-open={open || undefined}
      />{/if}
  </span>
  {#if Icon}
    <Icon size={16} class={cn('shrink-0', marks)} />
  {:else}
    <FileTypeIcon {name} {folder} {open} class={cn(ignored && 'opacity-50')} />
  {/if}
  {#if edit}
    {@render edit()}
  {:else}
    <CutText text={visibleText(name)} tip class="flex-1" />
    {@render trailing?.()}
    {#if dirty}
      <span class="mx-0.5 size-2 shrink-0 rounded-full bg-fg" role="img" aria-label={t('ui.unsaved')}></span>
    {:else if status && folder}
      <span
        class={cn(
          'mx-0.5 size-2 shrink-0 rounded-full',
          status === 'A' || status === '?' ? 'bg-change-add' : 'bg-change-mod',
        )}
        role="img"
        aria-label={t('ui.status.inside')}
      ></span>
    {:else if status}
      <StatusLetter {status} class="w-auto text-row font-semibold" />
    {/if}
  {/if}
</div>
