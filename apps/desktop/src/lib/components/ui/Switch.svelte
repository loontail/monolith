<script lang="ts">
  // On or off, at once (design-system.md 2.10). With `onchange` it moves when `checked` does: what
  // could not be saved goes back by itself.
  import { mergeProps, Switch } from 'bits-ui';
  import type { UserEvent } from '$lib/gate.svelte';
  import { cn } from '$lib/utils';
  import { rowLabel } from './around';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import type { SwitchProps } from './types';

  let {
    ref = $bindable(null),
    checked = $bindable(false),
    label,
    labelledby,
    describedby,
    disabled = false,
    why,
    busy = false,
    onchange,
    class: className,
    ...rest
  }: SwitchProps = $props();

  // In a settings row it is called as the row, unless it has a name of its own.
  const row = rowLabel();

  /** The click or key that is moving it now: the listener gets it, to tell the user's from a script's. */
  let moving: UserEvent | null = null;
  const NONE: UserEvent = { isTrusted: false };

  function set(next: boolean): void {
    if (onchange) onchange(next, moving ?? NONE);
    else checked = next;
  }

  /** bits-ui's click and key handlers, which move it at once, with their event kept meanwhile. */
  function moved<E extends Event>(handler: unknown): (event: E) => void {
    return (event) => {
      moving = event;
      try {
        if (typeof handler === 'function') handler(event);
      } finally {
        moving = null;
      }
    };
  }
</script>

<Switch.Root bind:checked={() => checked, set} disabled={disabled === true && !why}>
  {#snippet child({ props })}
    <Pressable
      bind:ref
      aria-label={label}
      aria-labelledby={labelledby ?? (label === undefined ? row?.labelledby : undefined)}
      aria-describedby={describedby ?? row?.describedby}
      {...mergeProps(
        {
          ...props,
          onclick: moved<MouseEvent>(props.onclick),
          onkeydown: moved<KeyboardEvent>(props.onkeydown),
        },
        rest,
      )}
      {why}
      {busy}
      class={cn(
        'relative hit-area inline-block h-5 w-[34px] shrink-0 rounded-full border border-transparent transition-colors',
        'forced-colors:border-line-strong forced-colors:bg-ground',
        checked
          ? 'bg-primary forced-colors:border-[Highlight] forced-colors:bg-[Highlight]'
          : 'bg-line-strong',
        className,
      )}
    >
      <span
        class={cn(
          'absolute top-px left-px grid size-4 place-items-center rounded-full transition-transform',
          checked
            ? 'translate-x-3.5 bg-on-primary forced-colors:bg-[HighlightText]'
            : 'bg-ground forced-colors:bg-fg',
        )}
      >
        {#if busy}<Spinner size={12} />{/if}
      </span>
    </Pressable>
  {/snippet}
</Switch.Root>
