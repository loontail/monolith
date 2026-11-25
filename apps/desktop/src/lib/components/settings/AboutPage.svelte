<script lang="ts">
  // Settings, About (docs/design/redesign/accounts-settings.md 2.9): the version, whether there is a
  // newer one (only in a build that has a feed, only on a click), the programs Monolith works with, the
  // folders it keeps, and what is wrong with the app. Nothing is downloaded, installed or updated.
  import { onMount } from 'svelte';
  import { BrandMark, Button, CardList, SettingRow } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { api, type ProgramId, type ProgramRow as Program, type UpdateInfo } from '$lib/ipc/client';
  import { app, layout, links, problems, ui } from '$lib/stores';
  import { openPicked } from '$lib/workspace/open';
  import { ask, openLogs } from './calls';
  import ProgramRow from './ProgramRow.svelte';
  import RowState from './RowState.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;

  // ---- The version ----

  let update = $state.raw<UpdateInfo | null>(null);
  let noAnswer = $state<string | null>(null);
  let checking = $state(false);

  async function check(): Promise<void> {
    checking = true;
    noAnswer = null;
    const asked = await ask(() => api.appUpdateCheck());
    checking = false;
    if (asked.ok) update = asked.data;
    else {
      update = null;
      noAnswer = asked.reason;
    }
  }

  let notice = $derived.by(() => {
    if (checking) return t('settings.about.notice');
    if (noAnswer !== null) return t('settings.about.noAnswer', { reason: noAnswer });
    if (update?.newer) return t('settings.about.available', { version: update.latest });
    return update ? t('settings.about.newest') : t('settings.about.notice');
  });

  // ---- The programs, read each time the page opens ----

  const PROGRAMS: readonly { id: ProgramId; label: MessageKey }[] = [
    { id: 'claude', label: 'settings.about.program.claude' },
    { id: 'git', label: 'settings.about.program.git' },
    { id: 'gh', label: 'settings.about.program.gh' },
    { id: 'glab', label: 'settings.about.program.glab' },
  ];
  let programs = $state.raw<readonly Program[]>([]);
  let reading = $state(true);
  let unread = $state<string | null>(null);

  async function readPrograms(): Promise<void> {
    reading = true;
    unread = null;
    const read = await ask(() => api.programsStatus());
    reading = false;
    if (read.ok) programs = read.data;
    else unread = read.reason;
  }
  onMount(() => void readPrograms());

  // ---- The folders ----

  type Folder = 'data' | 'logs' | 'licenses';
  let notOpened = $state.raw<Readonly<Partial<Record<Folder, string>>>>({});

  async function open(folder: Folder): Promise<void> {
    notOpened = { ...notOpened, [folder]: undefined };
    const opened = await ask<unknown>(async () => {
      if (folder === 'data') return api.openDataFolder();
      if (folder === 'logs') return api.openLogsFolder();
      const root = await api.openLicenses();
      if (root.status === 'ok') {
        openPicked(root.data, layout.projectId);
        ui.closeSettings();
      }
      return root;
    });
    if (!opened.ok) notOpened = { ...notOpened, [folder]: opened.reason };
  }

  let folders = $derived<readonly { id: Folder; label: MessageKey }[]>([
    { id: 'data', label: 'settings.about.folder.data' },
    { id: 'logs', label: 'settings.about.folder.logs' },
    ...(app.info?.licenses
      ? [{ id: 'licenses' as const, label: 'settings.about.folder.licenses' as const }]
      : []),
  ]);

  let wrong = $derived(problems.of('about', 'dev'));
</script>

<SettingsPage title={t('settings.nav.about')}>
  <div class="flex min-w-0 items-center gap-4" data-about-head>
    <BrandMark size={46} />
    <div class="min-w-0 flex-1">
      <div class="text-title leading-normal tracking-normal">
        {t('settings.about.name', { version: app.info?.version ?? '' })}
      </div>
      <div
        class={['min-w-0 wrap-anywhere', noAnswer === null ? 'text-muted' : 'text-error']}
        role="status"
        data-update={noAnswer !== null ? 'noAnswer' : update ? (update.newer ? 'newer' : 'newest') : 'none'}
      >
        {notice}
      </div>
      {#if app.info?.debug}<div class="text-muted">{t('settings.about.development')}</div>{/if}
    </div>
    {#if app.info?.updateFeed}
      {#if update?.newer && !checking}
        {@const page = update.page}
        <Button onclick={() => links.request(page)}>{t('settings.about.download')}</Button>
      {:else}
        <Button busy={checking} onclick={() => void check()}>
          {checking
            ? t('settings.about.checking')
            : noAnswer !== null
              ? t('ui.tryAgain')
              : t('settings.about.check')}
        </Button>
      {/if}
    {/if}
  </div>

  <CardList label={t('settings.about.programs')} density="settings" data-settings-group="programs">
    {#if unread !== null}
      <RowState label={t('settings.about.programs')} failed={unread} onretry={() => void readPrograms()} />
    {:else}
      {#each PROGRAMS as { id, label } (id)}
        {@const program = programs.find((p) => p.id === id)}
        <ProgramRow label={t(label)} row="program-{id}" {program} {reading} />
      {/each}
    {/if}
  </CardList>

  <CardList label={t('settings.about.folders')} density="settings" data-settings-group="folders">
    {#each folders as folder (folder.id)}
      {@const reason = notOpened[folder.id]}
      <SettingRow
        label={t(folder.label)}
        detail={reason === undefined ? undefined : t('settings.about.notOpened', { reason })}
        detailTone="error"
        data-setting-row="folder-{folder.id}"
      >
        <Button
          variant="ghost"
          size="sm"
          aria-label="{t('settings.about.open')}: {t(folder.label)}"
          onclick={() => void open(folder.id)}
        >
          {t('settings.about.open')}
        </Button>
      </SettingRow>
    {/each}
  </CardList>

  {#if wrong.length > 0}
    <CardList label={t('settings.about.problems')} density="settings" data-settings-group="problems">
      {#each wrong as problem (problem.id)}
        <!-- The whole text: the row is there to be read. -->
        <div class="flex items-center gap-[13px] px-3.5 py-[11px]" data-problem={problem.id}>
          <span class="min-w-0 flex-1 wrap-anywhere select-text">{t(problem.text, problem.params)}</span>
          {#if problem.action === 'logs'}
            <Button variant="ghost" size="sm" onclick={() => void openLogs()}>
              {t('settings.state.openLogs')}
            </Button>
          {/if}
        </div>
      {/each}
    </CardList>
  {/if}
</SettingsPage>
