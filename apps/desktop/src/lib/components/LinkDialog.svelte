<script lang="ts">
  // The step in front of every external link (docs/design/redesign/browser.md 2.10): the whole
  // address, then the system browser or Monolith's own, each only after a click. "Open here" waits for
  // the core's word that the browser would show it, and is not offered where it would not (an AI
  // vendor's site, the organization's policy, a port of the app, no engine) or where a page's own menu
  // asked for the system browser. A link that cannot be opened at all says why.
  import { tick } from 'svelte';
  import { Button, Dialog } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LinkRefusal } from '$lib/links';
  import { links } from '$lib/stores';

  const t = i18n.t;
  const REASON: Readonly<Record<LinkRefusal, MessageKey>> = {
    tooLong: 'browser.link.reason.tooLong',
    badCharacters: 'browser.link.reason.badCharacters',
    malformed: 'browser.link.reason.malformed',
    scheme: 'browser.link.reason.scheme',
    noHost: 'browser.link.reason.noHost',
    credentials: 'browser.link.reason.credentials',
  };

  let link = $derived(links.pending);
  let refusal = $derived(links.problem?.kind === 'refused' ? links.problem.reason : null);
  let failed = $derived(links.problem?.kind === 'openFailed' ? links.problem.message : null);
  let open = $derived(link !== null || refusal !== null);
  /** "Open here" stands while the core is asked and once it said yes. */
  let here = $derived(link?.pane === true && links.here !== 'no');
  /** The site, with its port, as the address bar would say it. */
  let host = $derived.by(() => {
    if (!link) return '';
    try {
      return new URL(link.url).host;
    } catch {
      return link.host;
    }
  });
  /** An address that is not encrypted shows its scheme in the colour of attention. */
  let plain = $derived(link !== null && !link.secure && link.url.startsWith('http://'));

  let system = $state<HTMLButtonElement | null>(null);
  let pane = $state<HTMLButtonElement | null>(null);
  // While the core is asked the system browser has the focus; once "Open here" may be pressed, it
  // takes the focus, unless the user moved it meanwhile.
  $effect(() => {
    if (links.here !== 'yes' || !pane) return;
    const target = pane;
    void tick().then(() => {
      if (document.activeElement === system) target.focus();
    });
  });
</script>

<Dialog
  {open}
  title={link ? t('browser.link.title', { host }) : t('browser.link.closed')}
  size="md"
  initialFocus="primary"
  busy={links.busy}
  onclose={() => links.cancel()}
  data-link-dialog={link ? (here ? 'here' : 'system') : 'refused'}
>
  {#if link}
    <div
      class="mono max-h-36 min-h-9 overflow-y-auto rounded-md border border-line-strong px-[11px] py-2 wrap-anywhere text-fg select-text"
      data-link-address
    >
      {#if plain}<span class="text-attention">http://</span>{link.url.slice(
          'http://'.length,
        )}{:else}{link.url}{/if}
    </div>
    {#if failed}
      <p class="text-label wrap-anywhere text-error select-text" role="alert">
        {t('browser.link.failed', { message: failed })}
      </p>
    {/if}
  {:else if refusal}
    <p class="text-muted select-text">{t(REASON[refusal])}</p>
  {/if}

  {#snippet aside()}
    {#if link}
      <Button variant="ghost" data-safe onclick={() => links.cancel()}>{t('browser.link.cancel')}</Button>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if link}
      <Button
        bind:ref={system}
        variant={here ? 'quiet' : 'primary'}
        busy={links.busy}
        onclick={() => void links.confirm()}
        data-link-system
      >
        {t('browser.link.system')}
      </Button>
      {#if here}
        <Button
          bind:ref={pane}
          variant="primary"
          disabled={links.here !== 'yes' || links.busy}
          onclick={() => links.confirmPane()}
          data-link-pane
        >
          {t('browser.link.here')}
        </Button>
      {/if}
    {:else}
      <Button variant="quiet" onclick={() => links.cancel()} data-link-close>
        {t('browser.link.close')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
