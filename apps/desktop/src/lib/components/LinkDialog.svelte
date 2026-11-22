<script lang="ts">
  // The confirm step in front of every external link (brief 3.2, 9.2): the full address and
  // its site, then the system browser only after a click on "Open in browser".
  import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
  import Globe from '@lucide/svelte/icons/globe';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LinkRefusal } from '$lib/links';
  import { links } from '$lib/stores';

  const t = i18n.t;
  const reasonText: Record<LinkRefusal, MessageKey> = {
    tooLong: 'link.reason.tooLong',
    badCharacters: 'link.reason.badCharacters',
    malformed: 'link.reason.malformed',
    scheme: 'link.reason.scheme',
    noHost: 'link.reason.noHost',
    credentials: 'link.reason.credentials',
  };

  let open = $derived(links.pending !== null || links.problem !== null);
  let problemText = $derived.by(() => {
    const p = links.problem;
    if (!p) return null;
    return p.kind === 'refused'
      ? t('link.refused', { reason: t(reasonText[p.reason]) })
      : t('link.openFailed', { message: p.message });
  });
</script>

<Dialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) links.cancel();
  }}
>
  <Dialog.Content class="sm:max-w-[520px]" showCloseButton={false}>
    <Dialog.Header>
      <Dialog.Title class="flex items-center gap-2.5">
        {#if links.pending}
          <Globe class="size-4 text-muted-foreground" />
        {:else}
          <TriangleAlert class="size-4 text-state-attention" />
        {/if}
        {t('link.title')}
      </Dialog.Title>
      {#if links.pending}
        <Dialog.Description>{t('link.body')}</Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if links.pending}
      <dl class="grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2.5 select-text">
        <dt class="text-[12.5px] text-muted-foreground">{t('link.site')}</dt>
        <dd class="font-semibold text-foreground">
          {links.pending.host}
          {#if !links.pending.secure}<span class="font-normal text-state-attention"> (http)</span>{/if}
        </dd>
        <dt class="text-[12.5px] text-muted-foreground">{t('link.address')}</dt>
        <dd
          class="max-h-36 overflow-y-auto rounded-md border border-border bg-background px-2.5 py-2 font-mono text-[12px] break-all text-body"
        >
          {links.pending.url}
        </dd>
      </dl>
    {/if}

    {#if problemText}
      <p class="text-[13px] text-state-attention select-text" role="alert">{problemText}</p>
    {/if}

    <Dialog.Footer>
      {#if links.pending}
        <Button variant="ghost" onclick={() => links.cancel()}>{t('link.cancel')}</Button>
        <Button disabled={links.busy} onclick={() => links.confirm()}>
          <ExternalLinkIcon />
          {t('link.open')}
        </Button>
      {:else}
        <Button variant="outline" onclick={() => links.cancel()}>{t('common.dismiss')}</Button>
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
