<script lang="ts">
  // A question in one band: its sign, the words and the buttons in a row (dialog.dom.test.ts).
  import Button from '../Button.svelte';
  import Dialog from '../Dialog.svelte';
  import type { CloseReason } from '../types';

  let { log }: { log: (what: string) => void } = $props();
  let open = $state(false);

  function close(reason: CloseReason) {
    log(reason);
    open = false;
  }
</script>

<Button id="opener" onclick={() => (open = true)}>Open</Button>

<Dialog
  {open}
  title="Bypass permissions in this chat?"
  description="Commands and edits go through without asking."
  kind="alert"
  initialFocus="safe"
  settleMs={700}
  onclose={close}
>
  {#snippet sign()}<span id="sign">!</span>{/snippet}
  {#snippet actions(gate)}
    <Button variant="ghost" data-safe onclick={() => close('button')}>Cancel</Button>
    <Button
      variant="softDanger"
      disabled={!gate.armed}
      onclick={(e: MouseEvent) => gate.takes(e) && log('done')}
    >
      Turn on
    </Button>
  {/snippet}
</Dialog>
