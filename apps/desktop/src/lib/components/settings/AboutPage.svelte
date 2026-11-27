<script lang="ts">
  // Settings, About (docs/design/redesign/accounts-settings.md 2.9): the version, whether there is a
  // newer one (only in a build that has a feed, only on a click), the programs Monolith works with, the
  // folders it keeps, and what is wrong with the app. Nothing is downloaded, installed or updated.
  import { onMount, tick } from 'svelte';
  import { BrandMark, Button, CardList, SettingRow } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { api, type ProgramId, type ProgramRow as Program, type UpdateInfo } from '$lib/ipc/client';
  import { app, layout, links, problems, ui } from '$lib/stores';
  import { openPicked } from '$lib/workspace/open';
  import ProblemAction from '../shell/ProblemAction.svelte';
  import { ask } from './calls';
  import ProgramRow from './ProgramRow.svelte';
  import RowState from './RowState.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;

  // ---- The version ----

  let update = $state.raw<UpdateInfo | null>(null);
  let noAnswer = $state<string | null>(null);
  let checking = $state(false);
  let checkButton = $state<HTMLButtonElement | null>(null);
  let downloadButton = $state<HTMLButtonElement | null>(null);

  async function check(): Promise<void> {
    const focused = checkButton !== null && document.activeElement === checkButton;
    checking = true;
    noAnswer = null;
    const asked = await ask(() => api.appUpdateCheck());
    checking = false;
    if (asked.ok) update = asked.data;
    else {
      update = null;
      noAnswer = asked.reason;
    }
    // The button that was pressed gives way to the page of the newer version: the focus goes there.
    if (focused && update?.newer) {
      await tick();
      downloadButton?.focus();
    }
  }

  /** What the check found, under the notice (which always stands, hard constraint 6). */
  let status = $derived.by(() => {
    if (checking) return '';
    if (noAnswer !== null) return t('settings.about.noAnswer', { reason: noAnswer });
    if (update?.newer) return t('settings.about.available', { version: update.latest });
    return update ? t('settings.about.newest') : '';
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

  /** "Try again": the row that said why gives way to the programs, and the focus goes to the first. */
  async function readAgain(): Promise<void> {
    const asked = readPrograms();
    await tick();
    document.querySelector<HTMLElement>('[data-settings-group="programs"] [data-setting-row]')?.focus();
    await asked;
  }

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

  /** What is wrong with the app and has no strip (shell.md 2.16); the debug overrides in a debug build. */
  let wrong = $derived(problems.about);
</script>

<SettingsPage title={t('settings.nav.about')}>
  <div class="flex min-w-0 items-center gap-4" data-about-head>
    <BrandMark size={46} />
    <div class="min-w-0 flex-1">
      <div class="text-title leading-normal">
        {t('settings.about.name', { version: app.info?.version ?? '' })}
      </div>
      <div class="text-muted" data-about-notice>{t('settings.about.notice')}</div>
      {#if app.info?.debug}<div class="text-muted">{t('settings.about.development')}</div>{/if}
      <div
        class={['min-w-0 wrap-anywhere', noAnswer === null ? 'text-muted' : 'text-error']}
        role="status"
        data-update={noAnswer !== null ? 'noAnswer' : update ? (update.newer ? 'newer' : 'newest') : 'none'}
      >
        {status}
      </div>
    </div>
    {#if app.info?.updateFeed}
      {#if update?.newer && !checking}
        {@const page = update.page}
        <Button bind:ref={downloadButton} onclick={() => links.request(page)}>
          {t('settings.about.download')}
        </Button>
      {:else}
        <Button bind:ref={checkButton} busy={checking} onclick={() => void check()}>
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
      <RowState label={t('settings.about.programs')} failed={unread} onretry={() => void readAgain()} />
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
          <span class="min-w-0 flex-1 wrap-anywhere select-text">{t(problem.key, problem.params)}</span>
          <ProblemAction action={problem.action} size="sm" variant="ghost" />
        </div>
      {/each}
    </CardList>
  {/if}
</SettingsPage>
