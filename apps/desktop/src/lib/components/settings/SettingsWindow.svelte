<script lang="ts">
  // The Settings window: its menu and the page of the
  // open section. It opens where it was left, or at what a link asked for: a row is scrolled to, has
  // the focus and is lit for a moment; what else is asked for is the page's. Values apply at once,
  // so closing it never asks. X, Esc and a click outside close it, after whatever lies over it.
  import type { Component } from 'svelte';
  import { tick, untrack } from 'svelte';
  import { ErrorState, LoadingState, Window } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, settingsAccount, ui } from '$lib/stores';
  import type { SettingsSection } from '$lib/settings/sections';
  import Notices from '../shell/Notices.svelte';
  import PaneEdge, { paneWidth } from '../shell/PaneEdge.svelte';
  import { light, whenThere } from './focus';
  import Late from './Late.svelte';
  import { entryOf } from './sections';
  import SettingsNav from './SettingsNav.svelte';

  const t = i18n.t;

  let entry = $derived(entryOf(ui.settings.section));
  /** The pages that were opened, by their section. */
  let pages = $state.raw<Readonly<Partial<Record<SettingsSection, Component>>>>({});
  /** Why a page could not be loaded. */
  let unloaded = $state.raw<Readonly<Partial<Record<SettingsSection, string>>>>({});
  let host = $state<HTMLElement>();
  let Page = $derived(pages[entry.id]);

  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function load(id: SettingsSection): Promise<void> {
    unloaded = { ...unloaded, [id]: undefined };
    try {
      const loaded = await entryOf(id).view();
      pages = { ...pages, [id]: loaded.default };
    } catch (e) {
      unloaded = { ...unloaded, [id]: reason(e) };
    }
  }

  $effect(() => {
    const id = entry.id;
    if (ui.settings.open && !untrack(() => pages[id])) void untrack(() => load(id));
  });

  $effect(() => {
    if (!ui.settings.open) untrack(() => settingsAccount.closed());
  });

  // The row a link asked for, once its page shows it.
  $effect(() => {
    const row = ui.settings.focus?.row;
    if (!ui.settings.open || !row || !Page || !host) return;
    const element = host;
    let stop: (() => void) | undefined;
    void tick().then(() => {
      stop = whenThere(element, `[data-setting-row="${CSS.escape(row)}"]`, (found) => {
        light(found);
        ui.focusTaken();
      });
    });
    return () => stop?.();
  });

  /** Into the page: its first control, else the page itself. */
  function enter(): void {
    const first = host?.querySelector<HTMLElement>(
      'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), textarea, select, [tabindex="0"]',
    );
    (first ?? host)?.focus();
  }

  function close(): void {
    // A recorder has Esc to itself; a click outside ends it with the window.
    keymap.recording = false;
    ui.closeSettings();
  }
</script>

<Window
  open={ui.settings.open}
  title={t('settings.title')}
  label={t('settings.title')}
  closeLabel={t('settings.close')}
  onclose={close}
  navWidth={paneWidth('settingsMenu')}
  data-settings
  data-measure="settings-window"
>
  {#snippet nav()}
    <SettingsNav section={entry.id} onselect={(section) => ui.showSection(section)} onenter={enter} />
  {/snippet}
  {#snippet navEdge()}
    <PaneEdge id="settingsMenu" label={t('settings.menuWidth')} />
  {/snippet}
  <div
    bind:this={host}
    id="settings-page"
    role="tabpanel"
    aria-labelledby="settings-tab-{entry.id}"
    tabindex="-1"
    data-settings-section={entry.id}
    class="flex min-h-0 flex-1 flex-col focus-inset [&_[data-lit]]:bg-selected"
  >
    {#key entry.id}
      <svelte:boundary>
        {#if unloaded[entry.id] !== undefined}
          {@render broken(unloaded[entry.id] ?? '', () => void load(entry.id))}
        {:else if Page}
          <Page />
        {:else}
          <Late><LoadingState scale="page" /></Late>
        {/if}
        {#snippet failed(error, reset)}
          {@render broken(reason(error), reset)}
        {/snippet}
      </svelte:boundary>
    {/key}
  </div>
  <!-- The notices while the window is open, at the foot of its page: they cover none of it. -->
  <Notices place="window" />
</Window>

{#snippet broken(details: string, again: () => void)}
  <ErrorState
    scale="page"
    title={t('settings.state.pageFailed')}
    {details}
    actions={[{ label: t('ui.tryAgain'), onclick: again }]}
  />
{/snippet}
