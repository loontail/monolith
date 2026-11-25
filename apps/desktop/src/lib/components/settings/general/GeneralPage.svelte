<script lang="ts">
  // Settings, General (docs/design/redesign/accounts-settings.md 2.2).
  import { CardList } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { CHAT_ROWS, GIT_ROWS, type GeneralRow } from '$lib/settings/general';
  import { cli } from '$lib/stores';
  import SettingChoice from '../SettingChoice.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import SettingSwitch from '../SettingSwitch.svelte';
  import NotifyRows from './NotifyRows.svelte';
  import WindowRows from './WindowRows.svelte';

  const t = i18n.t;
  const groups: readonly { id: string; label: MessageKey; rows: readonly GeneralRow[] }[] = [
    { id: 'chats', label: 'settings.general.chats', rows: CHAT_ROWS },
    { id: 'git', label: 'settings.general.git', rows: GIT_ROWS },
  ];

  // Whether the installed CLI takes the flag of a row; until it is known, it does.
  $effect(() => {
    if (cli.available && !cli.info && !cli.loading && !cli.error) void cli.load();
  });
  function needs(row: GeneralRow): string | undefined {
    if (row.kind !== 'switch' || row.flag === undefined || cli.info?.[row.flag] !== false) return undefined;
    return t('settings.general.needs', {
      program: t('settings.about.program.claude'),
      version: cli.info.gate,
    });
  }
</script>

<SettingsPage title={t('settings.nav.general')}>
  <WindowRows />
  <NotifyRows />
  {#each groups as group (group.id)}
    {#if group.rows.length > 0}
      <CardList label={t(group.label)} density="settings" data-settings-group={group.id}>
        {#each group.rows as row (row.row)}
          {#if row.kind === 'switch'}
            <SettingSwitch setting={row.setting} row={row.row} label={t(row.label)} needs={needs(row)} />
          {:else}
            <SettingChoice
              setting={row.setting}
              row={row.row}
              label={t(row.label)}
              look={row.kind}
              items={row.items.map((item) => ({
                value: item.value,
                label: t(item.label),
                ...(item.detail ? { detail: t(item.detail) } : {}),
              }))}
            />
          {/if}
        {/each}
      </CardList>
    {/if}
  {/each}
</SettingsPage>
