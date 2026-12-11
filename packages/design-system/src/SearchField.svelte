<script lang="ts">
  // A field that finds: panels (30 px), an island's head (32 px, in its corner), popovers (30 px, as
  // high as their rows, its placeholder in the secondary tone on their frost), the first row of Search (48 px, with a line under it and no border) and the
  // top line of a popover's list (40 px, no border and no line of its own: its head's line is under
  // it, from edge to edge). The clear button stands there while there is something to clear and it
  // may be, as far from the end as from the top; `FieldToggle`s after it, 2 apart, the last as far
  // from the end as from the top.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import { Search, X } from './icons';
  import IconButton from './IconButton.svelte';
  import Input from './Input.svelte';
  import Spinner from './Spinner.svelte';
  import type { SearchFieldProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(''),
    placeholder,
    size = 'md',
    lead: leadWidth,
    inset = 10,
    gap: words,
    toggles,
    busy = false,
    invalid = false,
    clearKeys,
    onclear,
    class: className,
    ...rest
  }: SearchFieldProps = $props();

  let bar = $derived(size === 'bar');
  /** Without a box: Search's first row, or a popover's top line. */
  let bare = $derived(bar || size === 'line');
  /** Where it heads a list, the rows' place for their icons, px: its glyph centred in one as wide. */
  let lead = $derived(bare ? undefined : (leadWidth ?? (size === 'pop' ? 16 : undefined)));
  /** From its glyph's place to its words, px. */
  let gap = $derived(words ?? 10);
  const GAP = { 8: 'gap-2', 10: 'gap-icon' } as const;

  function clear(): void {
    value = '';
    ref?.focus();
    onclear?.();
  }
</script>

<Input
  bind:ref
  bind:value
  role="searchbox"
  {...rest}
  size="sm"
  {bare}
  frost={size === 'pop'}
  {invalid}
  {placeholder}
  aria-label={rest['aria-label'] ?? placeholder}
  class={cn(
    // The clear button's 20 px 4 from the end in a field of 30, 5 from its top and foot (8 round: it
    // is 3, inside the field's curve); 6 in one of 32, as from its top (8 round: 2, so the scale's
    // least, 3); the toggles' 22 px 4 from it. Under forced colours the border's pixel is in it.
    !toggles && size === 'head' ? 'pr-1.5' : 'pr-1',
    // Over a list its glyph stands where the rows' icons do, 10 from its edge (8 over rows of that
    // padding), and its words where theirs do: 10 after the place, 8 after the group heads' icons of
    // Git's refs.
    lead !== undefined && [inset === 10 ? 'pl-2.5' : 'pl-2', GAP[gap]],
    // In a panel, 8 px into its 14: 6 round, as high as its rows. As a bar its glyph and its words
    // stand where the rows' icons and words under it do, and a line from edge to edge closes it (under
    // glass the rim's, from ring to ring: a pixel in from each edge, that pixel out of its padding).
    size === 'pop' && 'h-control rounded-sm',
    // In an island's head, in its corner: 6 from its top, its foot and its end (44 = 6 + 32 + 6), its
    // island's 14 less 6 round (`Bar`'s `nested-1.5`).
    size === 'head' && 'h-control-md rounded-nested',
    bar &&
      'mx-px h-12 w-auto gap-icon rounded-none border-x-0 border-t-0 border-line pr-3 pl-[calc(var(--space-glyph)-1px)] has-[input:focus]:border-line keys:has-[input:focus]:border-line glass:border-b-rim',
    // The top line of a popover's list, from rim to rim: its glyph where the rows' icons stand under
    // it (the inset and a row's start, less the rim's pixel it starts after), its words 10 after.
    size === 'line' && 'h-10 gap-icon rounded-none border-0 pl-[calc(var(--space-glyph)-1px)]',
    className,
  )}
>
  {#snippet leading()}
    <span
      class={cn(
        'grid shrink-0 place-items-center',
        bare ? 'size-4 text-muted' : 'h-3.5 text-faint',
        !bare && (lead === 20 ? 'w-5' : lead === 16 ? 'w-4' : 'w-3.5'),
      )}
    >
      {#if busy}<Spinner />{:else}<Search size={bare ? 16 : 14} />{/if}
    </span>
  {/snippet}
  {#snippet trailing()}
    {#if value !== '' && !rest.disabled && !rest.readonly}
      <!-- 4 from the toggles after it, so its 24 px target and theirs do not meet. -->
      <IconButton
        label={i18n.t('ui.clear')}
        keys={clearKeys}
        icon={X}
        size="xs"
        corner="2xs"
        class={toggles ? 'mr-0.5' : undefined}
        onclick={clear}
      />
    {/if}
    {@render toggles?.()}
  {/snippet}
</Input>
