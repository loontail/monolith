<script lang="ts">
  // The status bar's CLI item (W3-11; brief 8.2): the Claude Code version Monolith runs, or that
  // there is no usable one; a click opens Settings › Command line. Nothing here checks for updates
  // (C12).
  import { i18n } from '$lib/i18n/index.svelte';
  import { cli, ui } from '$lib/stores';
  import StatusButton from './StatusButton.svelte';

  const t = i18n.t;
</script>

{#if cli.info}
  {#if cli.info.version}
    <StatusButton
      data-status-cli="ok"
      aria-label={t('attention.cli.versionLabel', { version: cli.info.version })}
      title={t('attention.cli.versionLabel', { version: cli.info.version })}
      onclick={() => ui.openSettings('commandLine')}
    >
      <span class="tabular-nums">{t('attention.cli.version', { version: cli.info.version })}</span>
    </StatusButton>
  {:else}
    <StatusButton tone="error" data-status-cli="none" onclick={() => ui.openSettings('commandLine')}>
      {t('attention.cli.none')}
    </StatusButton>
  {/if}
{/if}
