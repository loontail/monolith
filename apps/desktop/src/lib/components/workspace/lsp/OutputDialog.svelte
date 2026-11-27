<script lang="ts">
  // A language server's error output and the messages it asked to show (files-editor.md 2.15): read
  // from memory on the user's click, never written to Monolith's logs or to disk. Server text stays
  // text.
  import { Button, CodeBlock, Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let output = $derived(lspUi.output);
  let messages = $derived(output?.messages.map((m) => m.text).join('\n') ?? '');
</script>

<Dialog
  open={output !== null}
  title={output ? t('intel.output.title', { name: output.name }) : ''}
  onclose={() => (lspUi.output = null)}
  data-lsp-output
>
  {#if output}
    <p class="text-muted">{t('intel.output.note')}</p>
    {#if output.text}
      <div class="max-h-[40vh] min-h-0 overflow-y-auto">
        <CodeBlock code={output.text} data-lsp-stderr />
      </div>
    {:else}
      <p class="text-muted">{t('intel.output.empty')}</p>
    {/if}
    {#if messages}
      <div class="max-h-[24vh] min-h-0 overflow-y-auto">
        <CodeBlock code={messages} language={t('intel.output.messages')} data-lsp-messages />
      </div>
    {/if}
  {/if}
  {#snippet actions()}
    <Button variant="quiet" onclick={() => (lspUi.output = null)}>{t('ui.close')}</Button>
  {/snippet}
</Dialog>
