<script lang="ts">
  // A per-chat choice's switch (W3-02b): on or off for this chat. It only calls `onToggle` on
  // the user's click (C4); the runtime decides whether the running chat takes it now.
  import { cn } from '$lib/utils';

  let {
    on,
    label,
    disabled = false,
    hint,
    onToggle,
    data,
  }: {
    on: boolean;
    /** The accessible name ("<name> in this chat"). */
    label: string;
    disabled?: boolean;
    /** A tooltip. */
    hint?: string;
    onToggle: () => void;
    /** `data-choice-switch` value (tests and snapshots). */
    data: string;
  } = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={on}
  aria-label={label}
  title={hint}
  {disabled}
  data-choice-switch={data}
  class={cn(
    'flex h-4 w-7 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
    on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
  )}
  onclick={onToggle}
>
  <span
    class={cn(
      'size-3 rounded-full transition-transform duration-150',
      on ? 'translate-x-3 bg-background' : 'bg-muted-foreground',
    )}
  ></span>
</button>
