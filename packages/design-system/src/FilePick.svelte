<script lang="ts">
  // Opens the system's file picker from a button of its children. What is picked is handed over;
  // picking the same file again counts again.
  import type { FilePickProps } from './types';

  let { accept, multiple = false, onpick, children }: FilePickProps = $props();

  let input = $state<HTMLInputElement | null>(null);

  function picked(): void {
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length > 0) onpick(files);
  }
</script>

<input bind:this={input} type="file" {accept} {multiple} onchange={picked} class="hidden" tabindex="-1" />
{@render children({ open: () => input?.click() })}
