<script lang="ts">
  // Several lines of text to type: in a box on `ground`, or `bare` inside a
  // card of its own (a commit message, the composer). It grows with what is in it.
  import { cn } from '$lib/utils';
  import { notInButton } from './around';
  import type { TextareaProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(''),
    bare = false,
    mono = false,
    rows,
    minHeight = bare || rows ? 0 : 84,
    maxHeight,
    maxRows,
    invalid = false,
    class: className,
    ...rest
  }: TextareaProps = $props();

  notInButton('A field');

  // WebKit on the platforms to come may not size a field by its content yet.
  const grows = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
  $effect(() => {
    void value;
    if (grows || !ref) return;
    ref.style.height = 'auto';
    ref.style.height = `${ref.scrollHeight + ref.offsetHeight - ref.clientHeight}px`;
  });
</script>

<textarea
  bind:this={ref}
  bind:value
  autocomplete="off"
  spellcheck="false"
  aria-invalid={invalid ? 'true' : undefined}
  rows={rows ?? 1}
  data-bare={bare ? '' : undefined}
  {...rest}
  class={cn(
    'block w-full min-w-0 resize-none text-fg outline-none placeholder:text-faint disabled:text-disabled',
    mono ? 'font-mono text-code' : 'text-base',
    bare ? 'bg-transparent' : 'rounded-md border surface-ground px-[13px] py-[11px] transition-colors',
    // The border says what is wrong; the focus is a ring around it then.
    !bare &&
      (invalid
        ? 'border-error focus:ring-1 focus:ring-edge-focus keys:focus:ring-focus'
        : 'border-edge focus:border-edge-focus keys:focus:border-focus'),
    className,
  )}
  style:field-sizing="content"
  style:min-height={minHeight > 0
    ? `${minHeight}px`
    : rows
      ? `calc(${rows}lh + ${bare ? 0 : 24}px)`
      : undefined}
  style:max-height={maxHeight !== undefined
    ? `${maxHeight}px`
    : maxRows
      ? `calc(${maxRows}lh + ${bare ? 0 : 24}px)`
      : undefined}></textarea>
