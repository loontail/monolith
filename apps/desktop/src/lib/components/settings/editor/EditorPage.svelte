<script lang="ts">
  // Settings, Editor and terminal: how files are saved and how texts show (every open one at once,
  // as the switches of a text's status line set them too), the languages with their servers and
  // whether the installed ones update themselves, and the shell of new terminals. Opening it makes
  // no request.
  import { onMount } from 'svelte';
  import { CardList, Skeleton } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { errorText } from '$lib/lsp/store.svelte';
  import { lsp } from '$lib/stores';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { languageOrder, languageRows } from '$lib/workspace/lsp/rows';
  import Late from '../Late.svelte';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import SettingSwitch from '../SettingSwitch.svelte';
  import InstallDialog from './InstallDialog.svelte';
  import LanguageRow from './LanguageRow.svelte';
  import ShellRow from './ShellRow.svelte';

  const t = i18n.t;

  // Servers come and go outside the app too.
  onMount(() => void lsp.load());

  /** As it was when the page opened: a row stays where it was pressed. */
  let order = $state.raw<readonly string[] | null>(null);
  $effect.pre(() => {
    if (order === null && lsp.overview) order = languageOrder(lsp.overview);
  });

  let rows = $derived(
    lsp.overview
      ? languageRows(t, lsp.overview, order ?? languageOrder(lsp.overview), {
          progress: lsp.progress,
          failures: lsp.failures,
          switching: lsp.switching,
          health: (language) => activeLsp.clients?.health(language) ?? null,
        })
      : null,
  );

  /** The language whose install is asked about. */
  let asked = $state<string | null>(null);
</script>

<SettingsPage title={t('settings.nav.editor')}>
  <CardList label={t('settings.editor.editor')} density="settings" data-settings-group="editor">
    <SettingSwitch setting="editor.autosave" row="autosave" label={t('settings.editor.autosave')} />
    <SettingSwitch setting="editor.formatOnSave" row="format-on-save" label={t('settings.editor.format')} />
    <SettingSwitch setting="editor.wrapLines" row="wrap-lines" label={t('settings.editor.wrap')} />
    <SettingSwitch setting="editor.showSpaces" row="show-spaces" label={t('settings.editor.spaces')} />
  </CardList>

  <CardList label={t('settings.editor.languages')} density="settings" data-settings-group="languages">
    {#if rows}
      {#each rows as row (row.id)}
        <LanguageRow {row} oninstall={() => (asked = row.id)} />
      {/each}
    {:else if lsp.error}
      <RowState
        label={t('settings.editor.languages')}
        failed={errorText(lsp.error)}
        onretry={() => void lsp.load()}
      />
    {:else}
      <Late>
        <div class="px-3.5 py-3" data-languages-loading><Skeleton lines={3} label={t('ui.loading')} /></div>
      </Late>
    {/if}
    <SettingSwitch setting="lsp.autoUpdate" row="lsp-auto-update" label={t('settings.editor.autoUpdate')} />
  </CardList>

  <CardList label={t('settings.editor.terminal')} density="settings" data-settings-group="terminal">
    <ShellRow />
  </CardList>
</SettingsPage>

<InstallDialog language={asked} onclose={() => (asked = null)} />
