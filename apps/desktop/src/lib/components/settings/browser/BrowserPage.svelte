<script lang="ts">
  // Settings › Browser (docs/design/redesign/browser.md 2.11): where words that are not an address go,
  // what the sites were allowed, and what the engine sends Microsoft. The profiles have a section of
  // their own (0.1). Opening it starts nothing and asks nobody; every change is a click, and what could
  // not be stored says so under its row.
  import { ENGINES } from '$lib/browser/address.svelte';
  import { errorKey } from '$lib/browser/model';
  import type { BrowserSettings } from '$lib/browser/port';
  import type { MicrosoftChoice, PageError } from '$lib/browser/store.svelte';
  import { CardList, EmptyState, Select, SettingRow, Switch } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import SiteRules from './SiteRules.svelte';

  const t = i18n.t;

  let reading = $state(true);
  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    // What changed since the window first asked: profiles, choices, what open pages run with.
    await browser.refreshChoices();
    reading = false;
  }
  void read();

  let settings = $derived(browser.settings);
  let can = $derived(browser.status?.capabilities ?? null);
  /** Why the last change of a row was not stored, by row; until its next change. */
  let failed = $state<Partial<Record<string, string>>>({});
  const said = (row: string) => ({
    onerror: (error: PageError) => (failed = { ...failed, [row]: t(errorKey(error.code)) }),
  });

  function search(value: BrowserSettings['search']): void {
    failed = { ...failed, 'browser-search': undefined };
    void browser.setSettings({ search: value }, said('browser-search'));
  }

  let engines = $derived<{ value: BrowserSettings['search']; label: string }[]>([
    { value: 'ask', label: t('browser.settings.ask') },
    ...ENGINES.map((engine) => ({ value: engine.id, label: engine.label })),
  ]);

  interface Choice {
    id: MicrosoftChoice;
    row: string;
    label: MessageKey;
    note?: MessageKey;
  }
  let choices = $derived<Choice[]>([
    ...(can?.smartScreen
      ? [
          {
            id: 'smartScreen',
            row: 'browser-smartScreen',
            label: 'browser.settings.smart',
            note: 'browser.settings.smartNote',
          } as const,
        ]
      : []),
    ...(can?.runtimeServices
      ? [{ id: 'componentUpdates', row: 'browser-lists', label: 'browser.settings.lists' } as const]
      : []),
  ]);

  function choose(choice: Choice, on: boolean): void {
    failed = { ...failed, [choice.row]: undefined };
    void browser.setSettings({ [choice.id]: on }, said(choice.row));
  }

  /** The second line of a choice: why it was not stored, that open pages keep the old one, or its note. */
  function detailOf(choice: Choice): { text: string; tone: 'error' | 'muted' } | undefined {
    const wrong = failed[choice.row];
    if (wrong) return { text: wrong, tone: 'error' };
    // The one changed last, or the first while nothing was changed in this run.
    const stale = browser.status?.stale === true && (browser.lastChoice ?? choices[0]?.id) === choice.id;
    if (stale) return { text: t('browser.settings.stale'), tone: 'muted' };
    return choice.note ? { text: t(choice.note), tone: 'muted' } : undefined;
  }

  /** The status never came: each card says it once, with the way to ask again. */
  let unread = $derived(!settings && !reading && browser.statusFailed);
</script>

<SettingsPage title={t('settings.nav.browser')}>
  {#if browser.status && !browser.available}
    <CardList density="settings" data-settings-group="browser">
      <EmptyState scale="row" text={t('browser.error.unsupported')} />
    </CardList>
  {:else}
    <CardList label={t('browser.settings.search')} density="settings" data-settings-group="search">
      {#if settings}
        {@const wrong = failed['browser-search']}
        <SettingRow
          label={t('browser.settings.searchWith')}
          detail={wrong}
          detailTone="error"
          data-setting-row="browser-search"
        >
          <!-- It shows what is stored: a choice that was refused goes back by itself. -->
          <Select
            label={t('browser.settings.searchWith')}
            items={engines}
            value={settings.search}
            onchange={search}
            data-browser-search
          />
        </SettingRow>
      {:else}
        <RowState
          label={t('browser.settings.searchWith')}
          row="browser-search"
          busy={!unread}
          failed={unread ? t('browser.page.unread') : null}
          onretry={() => void read()}
        />
      {/if}
    </CardList>

    <CardList label={t('browser.settings.sites')} density="settings" data-settings-group="sites">
      <SiteRules />
    </CardList>

    {#if !settings || choices.length > 0}
      <CardList label={t('browser.settings.microsoft')} density="settings" data-settings-group="microsoft">
        {#if settings}
          {#each choices as choice (choice.id)}
            {@const detail = detailOf(choice)}
            <SettingRow
              label={t(choice.label)}
              detail={detail?.text}
              detailTone={detail?.tone}
              data-setting-row={choice.row}
            >
              <Switch
                checked={settings[choice.id]}
                onchange={(on) => choose(choice, on)}
                data-browser-choice={choice.id}
                data-measure="setting-switch"
              />
            </SettingRow>
          {/each}
        {:else}
          <RowState
            label={t('browser.settings.smart')}
            row="browser-smartScreen"
            busy={!unread}
            failed={unread ? t('browser.page.unread') : null}
            onretry={() => void read()}
          />
        {/if}
      </CardList>
    {/if}
  {/if}
</SettingsPage>
