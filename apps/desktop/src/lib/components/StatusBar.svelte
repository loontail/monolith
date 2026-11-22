<script lang="ts">
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { WarningCode } from '$lib/ipc/client';
  import { app, settings } from '$lib/stores';
  import Icon from './Icon.svelte';

  const t = i18n.t;
  const warningText: Record<WarningCode, MessageKey> = {
    settingsNotSaved: 'warning.settingsNotSaved',
    storageFailed: 'warning.storageFailed',
    foldersNotProtected: 'warning.foldersNotProtected',
    loggingDegraded: 'warning.loggingDegraded',
  };

  let open = $state(false);
  let messages = $derived.by(() => {
    const list = app.warnings.map((w) => t(warningText[w.code]));
    if (app.unreachable) list.push(t('warning.backendUnavailable'));
    if (settings.saveError) list.push(t('warning.saveFailed', { message: settings.saveError.message }));
    return list;
  });
  let signedIn = $derived(app.profiles.length);
</script>

<footer class="status" aria-label={t('status.label')}>
  <span class="item">
    <span class="dot" class:on={signedIn > 0} aria-hidden="true"></span>
    {t('status.profiles', { count: signedIn })}
  </span>
  <span class="item">{t('status.cli', { version: t('status.unknown') })}</span>
  {#if app.info?.debug}
    <span class="item debug">{t('status.debug')}</span>
  {/if}
  <span class="spacer"></span>
  {#if messages.length > 0}
    <div class="warnings">
      <button type="button" class="warn" aria-expanded={open} onclick={() => (open = !open)}>
        <Icon name="warning" size={13} />
        {t('status.warnings', { count: messages.length })}
      </button>
      {#if open}
        <ul class="popover" role="list">
          {#each messages as message, index (index)}
            <li>{message}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <span class="item quiet"><Icon name="check" size={13} />{t('status.noWarnings')}</span>
  {/if}
</footer>

<style>
  .status {
    grid-area: status;
    display: flex;
    align-items: center;
    gap: 16px;
    height: var(--status-h);
    padding: 0 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-sidebar);
    color: var(--text-muted);
    font-size: var(--fs-xs);
    white-space: nowrap;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.5px solid var(--text-faint);
  }
  .dot.on {
    border-color: var(--ok);
    background: var(--ok);
  }
  .debug {
    color: var(--warn);
  }
  .spacer {
    flex: 1;
  }
  .quiet {
    color: var(--text-faint);
  }
  .warnings {
    position: relative;
  }
  .warn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 1px 8px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--warn);
    font-size: var(--fs-xs);
  }
  .warn:hover {
    background: var(--surface-hover);
  }
  .popover {
    position: absolute;
    right: 0;
    bottom: calc(100% + 6px);
    width: 360px;
    margin: 0;
    padding: 8px;
    list-style: none;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow);
    color: var(--text);
    white-space: normal;
    z-index: 10;
  }
  .popover li {
    padding: 6px 8px;
    font-size: var(--fs-sm);
  }
  .popover li + li {
    border-top: 1px solid var(--border);
  }
</style>
