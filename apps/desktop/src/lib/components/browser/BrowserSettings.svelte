<script lang="ts">
  // Settings › Browser (W4-08b; D4): search, what goes to third parties, the browser profiles, and
  // what each site was given. Every change is a click; opening this starts nothing and asks nobody.
  import { ENGINES } from '$lib/browser/address.svelte';
  import type { BrowserSettings } from '$lib/browser/port';
  import { Button, Select, Switch } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser, ui } from '$lib/stores';
  import BrowserProfiles from './BrowserProfiles.svelte';
  import SiteAnswers from './SiteAnswers.svelte';

  const t = i18n.t;
  let reading = $state(true);
  async function read(): Promise<void> {
    reading = true;
    await browser.ensure();
    await (browser.status ? browser.refreshProfiles() : browser.refresh());
    reading = false;
  }
  void read();

  /** Opened by "Manage profiles": the profiles are in view, once (until they have a section). */
  function asked(heading: HTMLElement): void {
    if (ui.settings.focus?.row !== 'browserProfiles') return;
    ui.settings.focus = null;
    heading.scrollIntoView({ block: 'start' });
  }

  let settings = $derived(browser.settings);
  let can = $derived(browser.status?.capabilities ?? null);

  interface Choice {
    id: 'smartScreen' | 'componentUpdates';
    label: MessageKey;
    note: MessageKey;
    shown: boolean;
  }
  let switches = $derived<Choice[]>([
    {
      id: 'smartScreen',
      label: 'browser.setting.smart',
      note: 'browser.setting.smart.note',
      shown: can?.smartScreen === true,
    },
    {
      id: 'componentUpdates',
      label: 'browser.setting.components',
      note: 'browser.setting.components.note',
      shown: can?.runtimeServices === true,
    },
  ]);

  let engines = $derived<{ value: BrowserSettings['search']; label: string }[]>([
    { value: 'ask', label: t('browser.setting.search.ask') },
    ...ENGINES.map((engine) => ({ value: engine.id, label: engine.label })),
  ]);
</script>

{#if browser.status && !browser.available}
  <p class="text-base text-muted">{t('browser.error.unsupported')}</p>
{:else if settings}
  <div class="flex max-w-[620px] flex-col gap-3" data-browser-settings>
    <div class="rounded-md border border-line px-4 py-3" data-setting="browser-search">
      <div class="flex items-start justify-between gap-6">
        <div class="min-w-0">
          <p class="text-base font-medium text-fg">{t('browser.setting.search')}</p>
          <p class="mt-0.5 text-label leading-5 text-muted">
            {t('browser.setting.search.note')}
          </p>
        </div>
        <!-- It shows what is stored: a choice that was refused goes back by itself. -->
        <Select
          class="shrink-0"
          label={t('browser.setting.search')}
          items={engines}
          value={settings.search}
          onchange={(search) => void browser.setSettings({ search })}
        />
      </div>
    </div>

    {#each switches.filter((s) => s.shown) as s (s.id)}
      <div
        class="flex items-start justify-between gap-6 rounded-md border border-line px-4 py-3"
        data-setting="browser-{s.id}"
      >
        <div class="min-w-0">
          <p id="browser-{s.id}-label" class="text-base font-medium text-fg">{t(s.label)}</p>
          <p id="browser-{s.id}-note" class="mt-0.5 text-label leading-5 text-muted">{t(s.note)}</p>
        </div>
        <Switch
          class="mt-0.5"
          checked={settings[s.id]}
          labelledby="browser-{s.id}-label"
          describedby="browser-{s.id}-note"
          onchange={(on) => void browser.setSettings({ [s.id]: on })}
        />
      </div>
    {/each}
    {#if browser.status?.stale}
      <p class="px-1 text-label text-faint" role="status" data-browser-stale>
        {t('browser.setting.stale')}
      </p>
    {/if}

    <h3 class="mt-3 scroll-mt-6 text-base font-medium text-fg" {@attach asked}>{t('browser.profiles')}</h3>
    <BrowserProfiles />

    <h3 class="mt-3 text-base font-medium text-fg">{t('browser.sites')}</h3>
    <SiteAnswers />
  </div>
{:else if reading}
  <p class="text-base text-muted" role="status">{t('browser.loading')}</p>
{:else}
  <p class="flex items-center gap-2 text-base text-muted" role="status" data-browser-unread>
    {t('browser.setting.unread')}
    <Button size="sm" variant="ghost" onclick={() => void read()}>{t('browser.page.tryAgain')}</Button>
  </p>
{/if}
