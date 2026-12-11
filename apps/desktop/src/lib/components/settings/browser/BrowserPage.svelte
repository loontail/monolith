<script lang="ts">
  // Settings › Browser: where words that are not an address go,
  // what the sites were allowed, and what the engine sends Microsoft. The profiles have a section of
  // their own. Opening it starts nothing and asks nobody; every change is a click, and what could
  // not be stored says so under its row.
  import { ENGINES } from '$lib/browser/address.svelte';
  import { errorKey } from '$lib/browser/model';
  import type { BrowserSettings } from '$lib/browser/port';
  import type { MicrosoftChoice, PageError } from '$lib/browser/store.svelte';
  import { CardList, EmptyState, Select, Switch } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import { ROW_STATE } from '../states';
  import SiteRules from './SiteRules.svelte';

  const t = i18n.t;

  let reading = $state(true);
  /** The last read found no status: each card says so until one comes, also while it asks again. */
  let unread = $state(false);
  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    // What changed since the window first asked: profiles, choices, what open pages run with.
    await browser.refreshChoices();
    unread = browser.status === null && browser.statusFailed;
    reading = false;
  }
  void read();

  let settings = $derived(browser.settings);
  let can = $derived(browser.status?.capabilities ?? null);
  /**
   * A row before the status: its spinner, or why it did not come with "Try again". It is the row
   * that shows the setting once it came, so that what Search lit keeps its light and gets its control.
   */
  let waiting = $derived(!settings && (reading || !unread));
  let notRead = $derived(!settings && unread ? t('browser.page.unread') : null);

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
  const SMART: Choice = {
    id: 'smartScreen',
    row: 'browser-smartScreen',
    label: 'browser.settings.smart',
    note: 'browser.settings.smartNote',
  };
  const LISTS: Choice = { id: 'componentUpdates', row: 'browser-lists', label: 'browser.settings.lists' };
  /** The engine's choices; before the status only the first, which may be there. */
  let choices = $derived<Choice[]>(
    settings ? [...(can?.smartScreen ? [SMART] : []), ...(can?.runtimeServices ? [LISTS] : [])] : [SMART],
  );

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
</script>

<SettingsPage title={t('settings.nav.browser')}>
  {#if browser.status && !browser.available}
    <CardList density="settings" data-settings-group="browser">
      <EmptyState scale="row" class={ROW_STATE} text={t('browser.error.unsupported')} />
    </CardList>
  {:else}
    <CardList label={t('browser.settings.search')} density="settings" data-settings-group="search">
      <RowState
        label={t('browser.settings.searchWith')}
        row="browser-search"
        busy={waiting}
        failed={notRead}
        onretry={() => void read()}
        detail={failed['browser-search']}
        detailTone="error"
      >
        {#if settings}
          <!-- It shows what is stored: a choice that was refused goes back by itself. -->
          <Select
            label={t('browser.settings.searchWith')}
            items={engines}
            value={settings.search}
            onchange={search}
            data-browser-search
          />
        {/if}
      </RowState>
    </CardList>

    <CardList label={t('browser.settings.sites')} density="settings" data-settings-group="sites">
      <SiteRules />
    </CardList>

    {#if choices.length > 0}
      <CardList label={t('browser.settings.microsoft')} density="settings" data-settings-group="microsoft">
        {#each choices as choice (choice.id)}
          {@const detail = detailOf(choice)}
          <RowState
            label={t(choice.label)}
            row={choice.row}
            busy={waiting}
            failed={notRead}
            onretry={() => void read()}
            detail={settings ? detail?.text : undefined}
            detailTone={detail?.tone}
          >
            {#if settings}
              <Switch
                checked={settings[choice.id]}
                onchange={(on) => choose(choice, on)}
                data-browser-choice={choice.id}
                data-measure="setting-switch"
              />
            {/if}
          </RowState>
        {/each}
      </CardList>
    {/if}
  {/if}
</SettingsPage>
