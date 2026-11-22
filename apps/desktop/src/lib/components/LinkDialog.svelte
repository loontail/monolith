<script lang="ts">
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LinkRefusal } from '$lib/links';
  import { links } from '$lib/stores';
  import Icon from './Icon.svelte';

  const t = i18n.t;
  const reasonText: Record<LinkRefusal, MessageKey> = {
    tooLong: 'link.reason.tooLong',
    badCharacters: 'link.reason.badCharacters',
    malformed: 'link.reason.malformed',
    scheme: 'link.reason.scheme',
    noHost: 'link.reason.noHost',
    credentials: 'link.reason.credentials',
  };

  let dialog: HTMLDialogElement | undefined = $state();
  let open = $derived(links.pending !== null || links.problem !== null);
  let problemText = $derived.by(() => {
    const p = links.problem;
    if (!p) return null;
    return p.kind === 'refused'
      ? t('link.refused', { reason: t(reasonText[p.reason]) })
      : t('link.openFailed', { message: p.message });
  });

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<dialog bind:this={dialog} class="link-dialog" aria-labelledby="link-title" onclose={() => links.cancel()}>
  {#if links.pending}
    <h2 id="link-title"><Icon name="globe" size={18} />{t('link.title')}</h2>
    <p class="body">{t('link.body')}</p>
    <dl>
      <dt>{t('link.site')}</dt>
      <dd class="host" class:insecure={!links.pending.secure}>{links.pending.host}</dd>
      <dt>{t('link.address')}</dt>
      <dd class="url mono">{links.pending.url}</dd>
    </dl>
    {#if problemText}
      <p class="problem" role="alert">{problemText}</p>
    {/if}
    <div class="buttons">
      <button type="button" class="secondary" onclick={() => links.cancel()}>{t('link.cancel')}</button>
      <button type="button" class="primary" disabled={links.busy} onclick={() => links.confirm()}>
        <Icon name="external" size={14} />
        {t('link.open')}
      </button>
    </div>
  {:else if problemText}
    <h2 id="link-title"><Icon name="warning" size={18} />{t('link.title')}</h2>
    <p class="problem" role="alert">{problemText}</p>
    <div class="buttons">
      <button type="button" class="secondary" onclick={() => links.cancel()}>{t('common.dismiss')}</button>
    </div>
  {/if}
</dialog>

<style>
  .link-dialog {
    width: min(560px, calc(100vw - 48px));
    padding: 22px 24px 20px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    user-select: text;
  }
  .link-dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 0 8px;
    font-family: var(--font-display);
    font-size: var(--fs-lg);
    font-weight: 600;
  }
  .body {
    margin: 0 0 16px;
    color: var(--text-muted);
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 8px 16px;
    margin: 0 0 18px;
  }
  dt {
    color: var(--text-faint);
    font-size: var(--fs-sm);
  }
  dd {
    margin: 0;
    min-width: 0;
  }
  .host {
    font-weight: 600;
  }
  .host.insecure::after {
    content: ' (http)';
    color: var(--warn);
    font-weight: 400;
  }
  .url {
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--bg);
    border: 1px solid var(--border);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
    max-height: 140px;
    overflow-y: auto;
  }
  .problem {
    margin: 0 0 14px;
    color: var(--warn);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  .buttons button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
  }
  .secondary {
    background: transparent;
  }
  .secondary:hover {
    background: var(--surface-hover);
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }
  .primary:disabled {
    opacity: 0.6;
  }
</style>
