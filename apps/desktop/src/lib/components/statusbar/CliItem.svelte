<script lang="ts">
  // The status bar's CLI item (W3-11; brief 8.2; W2-04): the Claude Code version Monolith
  // runs, or, when it is not the one Monolith was verified with, "CLI updated · re-verify"
  // until the user dismisses it for that version (once per version). Its popover explains
  // and links to Settings › Command line. Nothing here checks for updates (C12).
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { cliNotice } from '$lib/attention/model';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cli, settings, ui } from '$lib/stores';
  import StatusButton from './StatusButton.svelte';

  const t = i18n.t;
  let open = $state(false);
  let notice = $derived(cli.info ? cliNotice(cli.info, settings.cliVersionSeen) : null);

  function gotIt(version: string): void {
    void settings.setCliVersionSeen(version);
    open = false;
  }
</script>

{#if cli.info}
  {#if notice}
    <Popover.Root bind:open>
      <Popover.Trigger>
        {#snippet child({ props })}
          <StatusButton
            {...props}
            tone="attention"
            data-status-cli="updated"
            aria-label={t('attention.cli.updatedTitle')}
          >
            <RefreshCw class="size-3 shrink-0" aria-hidden="true" />
            <span>{t('attention.cli.updated')}</span>
          </StatusButton>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content side="top" align="end" class="w-80 p-3.5">
        <p class="text-[13px] font-semibold text-foreground">{t('attention.cli.updatedTitle')}</p>
        <p class="mt-1.5 text-[12.5px] leading-5 text-muted-foreground">
          {t('attention.cli.updatedBody', { version: notice.version, verified: notice.verified })}
        </p>
        <div class="mt-3 flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            onclick={() => {
              open = false;
              ui.openSettings('commandLine');
            }}
          >
            {t('attention.cli.open')}
          </Button>
          <Button size="sm" onclick={() => gotIt(notice.version)}>{t('attention.cli.gotIt')}</Button>
        </div>
      </Popover.Content>
    </Popover.Root>
  {:else if cli.info.version}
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
