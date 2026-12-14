<script lang="ts">
  // "Start {server}?": a language server whose program lies in the folder itself is repository code
  // (hard constraint 10). The dialog shows exactly what would run and where; its
  // Start, a single click of the user's once it was on screen for 700 ms, records the confirmation
  // for exactly that command line and folder and starts it. Cancel starts nothing.
  import { Button, Dialog } from '@monolith/design-system';
  import { READ_MS } from '@monolith/design-system/gate';
  import { i18n } from '$lib/i18n/index.svelte';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';

  const t = i18n.t;

  let entry = $derived(activeLsp.reviewing);
  let state = $derived(entry ? activeLsp.clients?.states.get(entry) : undefined);
  let preview = $derived(state?.kind === 'needsReview' ? state.preview : null);

  // Nothing to review any more (it started, the folder lost its trust): the dialog goes.
  $effect(() => {
    if (entry && !preview) activeLsp.reviewing = null;
  });

  const quote = (a: string) => (/[\s"]/u.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a);
  let command = $derived(
    preview ? [preview.launch.program, ...preview.launch.args].map(quote).join(' ') : '',
  );

  function close(): void {
    activeLsp.reviewing = null;
  }

  function start(event: MouseEvent): void {
    const key = entry;
    if (!key) return;
    activeLsp.reviewing = null;
    void activeLsp.clients?.review(key, event);
  }
</script>

<Dialog
  open={preview !== null}
  title={preview ? t('intel.confirm.title', { name: preview.launch.name }) : ''}
  description={t('intel.confirm.local')}
  size="sm"
  settleMs={READ_MS}
  initialFocus="safe"
  onclose={close}
  data-lsp-review
>
  {#if preview}
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label">
      <dt class="text-muted">{t('intel.confirm.program')}</dt>
      <dd class="font-mono wrap-anywhere select-text" data-lsp-program>{command}</dd>
      <dt class="text-muted">{t('intel.confirm.folder')}</dt>
      <dd class="wrap-anywhere select-text" data-lsp-folder>{preview.folder}</dd>
    </dl>
  {/if}
  {#snippet actions(gate)}
    <Button variant="ghost" onclick={close} data-safe>{t('common.cancel')}</Button>
    <Button
      variant="primary"
      disabled={!gate.armed}
      onclick={(e) => {
        if (gate.takes(e)) start(e);
      }}
      data-lsp-start
    >
      {t('intel.confirm.start')}
    </Button>
  {/snippet}
</Dialog>
