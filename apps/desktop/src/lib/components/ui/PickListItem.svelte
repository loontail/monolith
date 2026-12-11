<script lang="ts">
  // A row of a pick list, as a menu's row is drawn, shaded at once when it is pressed. What a name
  // hides (a bidi override, a zero-width character) shows as a token: names come from repositories,
  // folders and pages. One of a list where several are picked has a box at its start, as `Checkbox`
  // draws it; one that switches something (`on`) its switch at its end, as a menu's row.
  import { visibleText } from '$lib/cards/visibleText';
  import { cn } from '$lib/utils';
  import CutParts from './CutParts.svelte';
  import CutText from './CutText.svelte';
  import { Check, ChevronRight, FileTypeIcon } from './icons';
  import { matched } from './match';
  import { menuLines, menuSecond, ROW_GAP, rowBox, rowPressed } from './menu/look';
  import { pickOf } from './pick.svelte';
  import SwitchMark from './SwitchMark.svelte';
  import type { PickItemProps } from './types';

  let {
    value,
    label,
    match = [],
    hint,
    detail,
    path,
    sub,
    icon: Icon,
    iconSize = 16,
    file,
    leading,
    right,
    more = false,
    muted = false,
    mono = false,
    disabled = false,
    checked,
    on: switched,
    describedby,
    onselect,
  }: PickItemProps = $props();

  const { control } = pickOf();
  const id = $props.id();

  let on = $derived(control.active === value);
  /** The label in parts, those that match in weight 600; null where nothing matches. */
  let marked = $derived.by(() => {
    const parts = matched(label, match);
    return parts.some((part) => part.hit)
      ? parts.map((part) => ({ text: visibleText(part.text), class: part.hit ? 'font-semibold' : undefined }))
      : null;
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (the field has the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={on}
  aria-checked={checked ?? switched}
  aria-disabled={disabled || undefined}
  aria-describedby={describedby}
  data-pick-row
  data-value={value}
  class={cn(
    'flex items-center outline-none select-none',
    rowBox,
    ROW_GAP,
    // Of two lines, a menu's 48; in the command bar (a list of its own padding) 6 over and under them.
    sub && 'min-h-row-2 [[data-pick-inset]_&]:py-1.5',
    control.highlight === 'first' ? 'aria-selected:bg-hover' : 'hover:bg-hover aria-selected:bg-selected',
    rowPressed.option,
    muted && 'text-muted aria-selected:text-fg',
    disabled && 'disabled-ink',
  )}
  onclick={() => {
    if (!disabled) onselect();
  }}
  onpointermove={() => {
    if (!disabled) control.point(value);
  }}
  onmousedown={(e) => e.preventDefault()}
  {@attach () => control.add(value, id)}
>
  {#if checked !== undefined}
    <span
      class={cn(
        'grid size-check shrink-0 place-items-center rounded-2xs border-[1.5px] transition-colors',
        checked ? 'border-primary bg-primary text-on-primary' : 'border-edge',
      )}
      aria-hidden="true"
      data-box
    >
      {#if checked}<Check size={10} class="[stroke-width:1.5px]" />{/if}
    </span>
  {/if}
  {#if leading}
    <span class="flex shrink-0 text-muted">{@render leading()}</span>
  {:else if file}
    <FileTypeIcon name={file.name} folder={file.folder} />
  {:else if Icon}
    <Icon size={iconSize} class="shrink-0 text-muted" />
  {/if}
  <!-- With a second line 48 high, as a menu's row. -->
  <span class={menuLines}>
    <span class="flex min-w-0 gap-1">
      <!--
        What comes after the label gives way first, all of it: it has no width of its own but the
        room the label leaves, so the label is cut only once that is none.
      -->
      {#if marked}
        <CutParts parts={marked} tip class={mono ? 'font-mono text-code' : undefined} />
      {:else}
        <CutText text={visibleText(label)} tip class={mono ? 'font-mono text-code' : undefined} />
      {/if}
      {#if hint || detail || path}<span class="flex min-w-0 flex-1 gap-1 overflow-hidden">
          {#if hint}<CutText text={visibleText(hint)} tip class="text-muted" />{/if}
          {#if detail}<CutText text={visibleText(detail)} tip class="text-muted" />{/if}
          {#if path}<CutText
              text={visibleText(path)}
              tip
              at="start"
              align="start"
              class="flex-[1_1_0%] text-muted"
            />{/if}
        </span>{/if}
    </span>
    {#if typeof sub === 'string'}
      <CutText text={visibleText(sub)} tip class={cn('text-muted', menuSecond)} />
    {:else if typeof sub === 'function'}
      <!-- What it draws cuts itself (CutText). -->
      <span class={cn('min-w-0 overflow-hidden text-muted', menuSecond)}>{@render sub()}</span>
    {:else if sub}
      <CutParts parts={sub} tip class={cn('text-muted', menuSecond)} />
    {/if}
  </span>
  {#if right}<span class="flex shrink-0 items-center gap-2 text-label text-muted">
      {@render right()}
    </span>{/if}
  {#if more}<ChevronRight size={14} class="shrink-0 text-faint" />{/if}
  {#if switched !== undefined}<SwitchMark on={switched} />{/if}
</div>
