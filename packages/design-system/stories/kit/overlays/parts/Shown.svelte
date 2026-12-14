<script lang="ts">
  // A dialog's parent, as the app's are: it opens shown, closes when the dialog asks (the reason is
  // told under the button), and the button opens it again.
  import type { Snippet } from 'svelte';
  import Button from '../../../../src/Button.svelte';
  import type { CloseReason } from '../../../../src/types';

  let {
    label = 'Open again',
    children,
  }: {
    label?: string;
    children: Snippet<[{ open: boolean; close: (reason?: CloseReason) => void }]>;
  } = $props();

  let open = $state(true);
  let last = $state('');

  function close(reason: CloseReason = 'button'): void {
    last = reason;
    open = false;
  }
</script>

<div class="flex items-center gap-3">
  <Button variant="outline" onclick={() => (open = true)}>{label}</Button>
  {#if last}<span class="text-label text-muted" data-closed-by>Closed by: {last}</span>{/if}
</div>
{@render children({ open, close })}
