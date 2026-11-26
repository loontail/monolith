<script lang="ts">
  // A dialog whose action settles first, and a plain one (dialog.dom.test.ts).
  import Button from '../Button.svelte';
  import ConfirmDialog from '../ConfirmDialog.svelte';
  import Dialog from '../Dialog.svelte';
  import Input from '../Input.svelte';
  import type { CloseReason } from '../types';

  type Props = {
    log: (what: string) => void;
    kind?: 'confirm' | 'danger' | 'settle' | 'form' | 'text' | 'alert' | 'top' | 'steady';
    busy?: boolean;
    open?: boolean;
    focusBack?: () => boolean;
  };

  let { log, kind = 'form', busy = false, open = $bindable(false), focusBack }: Props = $props();
  let size = $state<'sm' | 'terminal'>('sm');

  function close(reason: CloseReason) {
    log(reason);
    open = false;
  }
</script>

<Button id="opener" onclick={() => (open = true)}>Open</Button>

{#if kind === 'confirm' || kind === 'danger' || kind === 'settle'}
  <ConfirmDialog
    bind:open
    title="Remove issue-tracker?"
    text="From atlas"
    confirm={{ label: 'Remove', danger: kind === 'danger', busy }}
    settleMs={kind === 'settle' ? 700 : undefined}
    onconfirm={() => log('confirmed')}
    oncancel={() => close('button')}
  />
{:else}
  <Dialog
    {open}
    title="Add a remote"
    {size}
    kind={kind === 'alert' ? 'alert' : 'dialog'}
    placement={kind === 'top' ? 'top' : 'centre'}
    steady={kind === 'steady'}
    {busy}
    onclose={close}
    {focusBack}
  >
    {#if kind === 'form' || kind === 'steady'}<Input aria-label="Name" id="name" />{:else}<p>
        Only text
      </p>{/if}
    {#if kind === 'steady'}<Button id="wider" onclick={() => (size = 'terminal')}>Wider</Button>{/if}
    {#snippet aside()}<Button variant="ghost" id="aside">Help</Button>{/snippet}
    {#snippet actions(gate)}
      <Button variant="ghost" data-safe onclick={() => close('button')}>Cancel</Button>
      <Button
        variant="primary"
        disabled={!gate.armed}
        onclick={(e: MouseEvent) => gate.takes(e) && log('done')}
      >
        Add
      </Button>
    {/snippet}
  </Dialog>
{/if}
