<script lang="ts">
  // One switch of a settings group: its name, and a second line only when there is something to say.
  import type { Snippet } from 'svelte';
  import { Switch } from '$lib/components/ui';

  let {
    id,
    label,
    on,
    onset,
    disabled = false,
    busy = false,
    note,
  }: {
    id: string;
    label: string;
    on: boolean;
    onset: (on: boolean) => void;
    disabled?: boolean;
    /** A change of it is on its way. */
    busy?: boolean;
    /** The second line. */
    note?: Snippet | undefined;
  } = $props();
</script>

<div class="flex items-center justify-between gap-3.5 px-3.5 py-2.5" data-setting={id}>
  <div class="min-w-0">
    <p id="{id}-label" class="text-base text-fg">{label}</p>
    {#if note}
      <div id="{id}-note" class="mt-0.5 text-label leading-5 text-muted">
        {@render note()}
      </div>
    {/if}
  </div>
  <Switch
    checked={on}
    labelledby="{id}-label"
    describedby={note ? `${id}-note` : undefined}
    {disabled}
    {busy}
    onchange={onset}
  />
</div>
