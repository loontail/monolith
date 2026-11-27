<script lang="ts" module>
  import { tv } from './tv';

  // A line of text to type (design-system.md 2.10). `--field` is the ground: `card`, in popovers
  // `ground`. Its edge has 3:1 on every surface (C9). The focus is the border, without an outline.
  // `bare`: without a box, in a strip that is the field; `bare="line"`: without a box among other
  // controls, the focus a line under the text. `size="page"` with `bare="line"`: a page's title
  // edited in place, at its size and height.
  const look = tv({
    base: 'flex w-full min-w-0 cursor-text items-center border border-edge bg-(--field) text-fg transition-colors has-[input:focus]:border-fg has-[input:disabled]:opacity-45',
    variants: {
      size: {
        md: 'h-8 gap-[9px] rounded-md px-[11px] text-base',
        sm: 'h-[30px] gap-[9px] rounded-md px-[11px] text-base',
        xs: 'h-[26px] gap-1.5 rounded-sm px-2 text-row',
        page: 'h-[1.2em] gap-2 rounded-md px-[11px] text-page',
      },
      // Forced colours draw a clear border too: one of the ground's colour stays unseen.
      bare: {
        true: 'border-transparent bg-transparent px-0 has-[input:focus]:border-transparent forced-colors:border-[Canvas]',
        line: 'rounded-none border-transparent bg-transparent px-0 has-[input:focus]:border-transparent has-[input:focus]:border-b-fg forced-colors:border-[Canvas]',
      },
      // The border says what is wrong; the focus is a ring around it then.
      invalid: {
        true: 'border-error has-[input:focus]:border-error has-[input:focus]:ring-1 has-[input:focus]:ring-fg',
      },
    },
  });
</script>

<script lang="ts">
  import { cn } from '$lib/utils';
  import { notInButton, rowLabel } from './around';
  import type { InputProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(''),
    size = 'md',
    mono = false,
    bare = false,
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
<div class={cn(look({ size, bare, invalid }), className)} data-measure={measure} onmousedown={focus}>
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
      'h-full min-w-0 flex-1 bg-transparent text-ellipsis outline-none placeholder:text-faint',
      mono && 'font-mono text-code',
    )}
  />
  {@render trailing?.()}
</div>
