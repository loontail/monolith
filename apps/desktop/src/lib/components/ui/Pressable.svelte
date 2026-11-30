<script lang="ts">
  // The button every other control that is pressed is made of, without a look of its own: the focus
  // ring, `why`, `busy`, one press for a key that is held, and how a disabled control is (its words
  // and icons in `--fg-disabled`; a look with a ground gives it `--fill-disabled`). Areas
  // build shapes of their own from it (a window tab, a graph row, a Git
  // tool); nothing else renders a <button>.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import { setButton } from './around';
  import { isHeld, withoutUse } from './press';
  import { tipProps } from './tip';
  import type { PressableProps } from './types';

  let {
    ref = $bindable(null),
    class: className,
    type = 'button',
    disabled = false,
    why,
    busy = false,
    pressed,
    inset = false,
    children,
    ...rest
  }: PressableProps = $props();

  setButton();

  let reason = $derived(why === '' ? undefined : why);
  let attributes = $derived<HTMLButtonAttributes>(reason !== undefined || busy ? withoutUse(rest) : rest);

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLButtonElement }): void {
    if (isHeld(event)) event.preventDefault();
    else attributes.onkeydown?.call(event.currentTarget, event);
  }
</script>

<button
  bind:this={ref}
  aria-pressed={pressed}
  {...attributes}
  {...reason === undefined
    ? {}
    : { ...tipProps({ text: reason }), 'aria-description': reason, 'data-why': '' }}
  {onkeydown}
  {type}
  disabled={disabled === true && reason === undefined}
  aria-disabled={reason !== undefined || busy ? 'true' : rest['aria-disabled']}
  aria-busy={busy ? 'true' : rest['aria-busy']}
  class={cn('disabled:text-disabled data-why:text-disabled', inset && 'focus-inset', className)}
>
  {@render children?.()}
</button>
