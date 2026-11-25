<script lang="ts">
  // One switch of a settings group: its name, and a second line only when there is something to say.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    id,
    label,
    on,
    onset,
    disabled = false,
    note,
  }: {
    id: string;
    label: string;
    on: boolean;
    onset: (on: boolean) => void;
    disabled?: boolean;
    /** The second line. */
    note?: Snippet | undefined;
  } = $props();
</script>

<div class="flex items-center justify-between gap-3.5 px-3.5 py-2.5" data-setting={id}>
  <div class="min-w-0">
    <p id="{id}-label" class="text-[13px] text-foreground">{label}</p>
    {#if note}
      <div id="{id}-note" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
        {@render note()}
      </div>
    {/if}
  </div>
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-labelledby="{id}-label"
    aria-describedby={note ? `${id}-note` : undefined}
    {disabled}
    class={cn(
      'flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
      on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
    )}
    onclick={() => onset(!on)}
  >
    <span
      class={cn(
        'size-4 rounded-full transition-transform duration-150',
        on ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
      )}
    ></span>
  </button>
</div>
