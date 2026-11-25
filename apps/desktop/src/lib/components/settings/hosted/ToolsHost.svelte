<script lang="ts">
  // Settings, Tools: an account's extension library (W4-06, W4-07) as it was, in the new window, until
  // CT-4 draws the page. It opens for the account a link asked for, else the open chat's, else the
  // first; opening it reads files only, the CLI is asked on a click.
  import { onDestroy, untrack } from 'svelte';
  import { EmptyState, Select } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, library, ui } from '$lib/stores';
  import AccountExtensions from '../../extensions/library/AccountExtensions.svelte';
  import SettingsPage from '../SettingsPage.svelte';

  const t = i18n.t;
  let live = $derived(accounts.live);

  $effect(() => {
    const asked = ui.settings.focus?.account;
    if (asked !== undefined) ui.focusTaken();
    const now = untrack(() => library.profileId);
    const chat = ui.chatId ? app.chat(ui.chatId)?.session.profileId : undefined;
    const ids = live.map((view) => view.profile.id);
    const id = [asked, now, chat].find((i) => i && ids.includes(i)) ?? ids[0];
    if (id && id !== now) untrack(() => void library.show(id, null, 'library'));
  });

  // Settings closed, or another section: what the library read of the CLI's text is dropped.
  onDestroy(() => library.close());
</script>

<SettingsPage title={t('settings.nav.tools')}>
  {#snippet actions()}
    {#if live.length > 0}
      <Select
        label={t('settings.tools.account')}
        value={library.profileId}
        items={live.map((view) => ({ value: view.profile.id, label: view.profile.label }))}
        onchange={(id) => void library.show(id, null, 'library')}
        data-library-account
      />
      <Select
        label={t('library.project')}
        value={library.projectId ?? ''}
        items={[
          { value: '', label: t('library.accountOnly') },
          ...app.projects.map((project) => ({ value: project.id, label: project.name })),
        ]}
        onchange={(id) => library.profileId && void library.show(library.profileId, id || null)}
        data-library-project
      />
    {/if}
  {/snippet}
  {#if library.profileId}
    <div class="min-w-0"><AccountExtensions /></div>
  {:else if live.length === 0}
    <EmptyState text={t('settings.tools.none')} />
  {/if}
</SettingsPage>
