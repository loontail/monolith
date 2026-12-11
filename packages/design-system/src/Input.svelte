<script lang="ts" module>
  import { tv } from './tv';

  // A line of text to type. `--field` is the ground: `card`, in popovers
  // `ground`. Its edge is calm (`--edge`); the focus is the border, without an outline: a little
  // brighter where the pointer put it (`--edge-focus`), the ring's colour where the keys did. Under
  // glass it is a plate that lies on its surface, its edge a ring inside it that is its focus as
  // well (theme.css `glass-field`); its border goes. What leads it stands as far from its words as an
  // icon from a row's.
  // `bare`: without a box, in a strip that is the field; `bare="line"`: without a box among other
  // controls, the focus a line under the text. A name renamed in place is an `InlineInput`.
  const look = tv({
    base: 'flex w-full min-w-0 cursor-text items-center border border-edge bg-(--field) text-fg transition-colors has-[input:focus]:border-edge-focus keys:has-[input:focus]:border-focus has-[input:disabled]:border-line-strong has-[input:disabled]:disabled-ink',
    variants: {
      size: {
        md: 'h-control-md gap-icon rounded-md px-3 text-base',
        sm: 'h-control gap-icon rounded-md px-3 text-base has-data-field-toggle:pr-1',
        xs: 'h-control-sm gap-1.5 rounded-sm px-2.5 text-row has-data-field-toggle:pr-0.5',
        row: 'h-6 gap-1.5 rounded-sm px-2.5 text-row has-data-field-toggle:pr-0.5',
      },
      // Forced colours draw a clear border too: one of the ground's colour stays unseen.
      bare: {
        false: 'glass-field',
        true: 'border-transparent bg-transparent px-0 has-[input:focus]:border-transparent keys:has-[input:focus]:border-transparent forced-colors:border-[Canvas]',
        line: 'rounded-none border-transparent bg-transparent px-0 has-[input:focus]:border-transparent keys:has-[input:focus]:border-transparent has-[input:focus]:border-b-edge-focus keys:has-[input:focus]:border-b-focus forced-colors:border-[Canvas]',
      },
      // The border says what is wrong; the focus is a ring around it then.
      invalid: {
        true: 'border-error has-[input:focus]:border-error keys:has-[input:focus]:border-error has-[input:focus]:outline has-[input:focus]:outline-offset-1 has-[input:focus]:outline-edge-focus keys:has-[input:focus]:outline-focus',
      },
    },
  });
</script>

<script lang="ts">
  import { cn } from './base/utils';
  import { inSettingRow, notInButton, rowLabel, setFlat } from './around';
  import type { InputProps } from './types';

  // In a settings row it is 24 high and 6 round: at the row's end it stands in the card's corner
  // (`SettingRow`).
  const inRow = inSettingRow();
  // An icon button in it (its clear) is flat: a plate with a rim in a field would be an object on an
  // object.
  setFlat();

  let {
    ref = $bindable(null),
    value = $bindable(''),
    size = 'md',
    mono = false,
    bare = false,
    frost = false,
    invalid = false,
    leading,
    trailing,
    class: className,
    'data-measure': measure,
    ...rest
  }: InputProps & { 'data-measure'?: string } = $props();

  notInButton('A field');
  // In a settings row it is called as the row, unless it has a name of its own.
  const row = rowLabel();

  /** A press beside the text is a press on it. */
  function focus(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const on = event.target instanceof Element ? event.target.closest('button, input, a, [tabindex]') : null;
    if (on && event.currentTarget.contains(on)) return;
    // What the mouse does next would take the focus away again.
    event.preventDefault();
    ref?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={cn(look({ size, bare, invalid }), inRow && !bare && 'h-6 rounded-sm', className)}
  data-measure={measure}
  data-row-control={inRow && !bare ? '' : undefined}
  data-field-box={bare ? undefined : ''}
  onmousedown={focus}
>
  {@render leading?.()}
  <input
    bind:this={ref}
    bind:value
    type="text"
    autocomplete="off"
    spellcheck="false"
    aria-invalid={invalid ? 'true' : undefined}
    aria-labelledby={rest['aria-label'] === undefined ? row?.labelledby : undefined}
    aria-describedby={row?.describedby}
    {...rest}
    class={cn(
      'h-full min-w-0 flex-1 bg-transparent text-ellipsis outline-none',
      // With no box it stands on what it is a part of, frost among them, where the faintest words do
      // not read (the command bar's, a popover's top line): there its placeholder is the secondary,
      // as on the frost of a popup (a pick list's field).
      bare || frost ? 'placeholder:text-muted' : 'placeholder:text-faint',
      mono && 'font-mono text-code',
    )}
  />
  <!-- What stands after the text, 2 apart, its `FieldToggle`s the last as far from the end as from the
       top; nothing there, no room (not even the gap before it). -->
  {#if trailing}
    <span class="flex shrink-0 items-center gap-0.5 [&:not(:has(*))]:hidden">{@render trailing()}</span>
  {/if}
</div>
