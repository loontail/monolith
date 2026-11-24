<script lang="ts">
  // A language server's stderr (W4-10): read from memory on the user's click, never written to
  // Monolith's logs or to disk.
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let output = $derived(lspUi.output);
</script>

<Dialog.Root
  open={output !== null}
  onOpenChange={(next) => {
    if (!next) lspUi.output = null;
  }}
>
  <Dialog.Content class="sm:max-w-[760px]" data-lsp-output>
    {#if output}
      <Dialog.Header>
        <Dialog.Title>{t('intel.output.title', { name: output.name })}</Dialog.Title>
        <Dialog.Description>{t('intel.output.note')}</Dialog.Description>
      </Dialog.Header>
      <pre
        class="max-h-[55vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11.5px] whitespace-pre-wrap text-body select-text">{output.text ||
          t('intel.output.empty')}</pre>
      <Dialog.Footer>
        <Button variant="secondary" onclick={() => (lspUi.output = null)}>{t('intel.output.close')}</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
