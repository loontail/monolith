<script lang="ts">
  // The confirm step in front of every external link (brief 3.2, 9.2): the full address and
  // its site, then the system browser only after a click on "Open in browser", or Monolith's
  // own (W4-08b) after a click on "Open in Monolith". The system browser comes first unless
  // the user picked the pane in Settings › Browser.
  import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
  import Globe from '@lucide/svelte/icons/globe';
  import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LinkRefusal } from '$lib/links';
  import { accounts, browser, links } from '$lib/stores';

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
  // Whether Monolith's browser can show it: a look at the status, nothing starts.
  $effect(() => {
    if (links.pending) void browser.ensure();
  });
  let pane = $derived(browser.available);
  let paneFirst = $derived(pane && browser.settings?.linksInPane === true);
  let identityName = $derived.by(() => {
    const identity = browser.defaultIdentity();
    return identity.kind === 'account'
      ? (accounts.view(identity.id)?.profile.label ?? identity.id)
      : t('browser.identity.clean');
  });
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
        <Dialog.Description>
          {t('link.body')}
          {#if pane}{t('browser.link.as', { name: identityName })}{/if}
        </Dialog.Description>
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
        {#if pane}
          <Button
            variant={paneFirst ? 'default' : 'outline'}
            class={paneFirst ? 'order-last' : undefined}
            disabled={links.busy}
            onclick={() => links.confirmPane()}
            data-link-pane
          >
            <PanelsTopLeft />
            {t('browser.link.pane')}
          </Button>
        {/if}
        <Button
          variant={paneFirst ? 'outline' : 'default'}
          disabled={links.busy}
          onclick={() => links.confirm()}
          data-link-system
        >
          <ExternalLinkIcon />
          {t('link.open')}
        </Button>
      {:else}
        <Button variant="outline" onclick={() => links.cancel()}>{t('common.dismiss')}</Button>
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
