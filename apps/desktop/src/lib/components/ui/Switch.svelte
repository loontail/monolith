<script lang="ts">
  // On or off, at once (design-system.md 2.10). With `onchange` it moves when `checked` does: what
  // could not be saved goes back by itself.
  import { mergeProps, Switch } from 'bits-ui';
  import { cn } from '$lib/utils';
  import Pressable from './Pressable.svelte';
  import { rowLabel } from './row-label';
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

  function set(next: boolean): void {
    if (onchange) onchange(next);
    else checked = next;
  }
</script>

<Switch.Root bind:checked={() => checked, set} disabled={disabled === true && !why}>
  {#snippet child({ props })}
    <Pressable
      bind:ref
      aria-label={label}
      aria-labelledby={labelledby ?? (label === undefined ? row?.labelledby : undefined)}
      aria-describedby={describedby ?? row?.describedby}
      {...mergeProps(props, rest)}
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
