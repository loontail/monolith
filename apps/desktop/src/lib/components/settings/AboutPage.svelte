<script lang="ts">
  // Settings, About: the version and its update (in a build that checks: Check for updates on a
  // click, Restart to update once a newer one is known, and the switch of the automatic checks), the
  // programs Monolith works with, the folders it keeps, and what is wrong with the app.
  import { onMount, tick } from 'svelte';
  import { BrandMark, Button, CardList, SettingRow } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { api, type ProgramRow as Program } from '$lib/ipc/client';
  import { ABOUT_PROGRAMS } from '$lib/settings/about';
  import { app, layout, problems, ui, updates } from '$lib/stores';
  import { canRetry, failureKey, percentOf } from '$lib/updates/model';
  import { openPicked } from '$lib/workspace/open';
  import ProblemAction from '../shell/ProblemAction.svelte';
  import { ask } from './calls';
  import ProgramRow from './ProgramRow.svelte';
  import RowState from './RowState.svelte';
  import SettingSwitch from './SettingSwitch.svelte';
  import SettingsPage from './SettingsPage.svelte';

  const t = i18n.t;

  // ---- The version and its update ----

  let current = $derived(updates.state);

  /** What is known of the update, under the notice (which always stands, hard constraint 6). */
  let status = $derived.by((): { text: string; kind: string; failed: boolean } => {
    if (updates.checking) return { text: '', kind: 'checking', failed: false };
    if (updates.checkFailed) {
      const text = t('settings.about.noAnswer', { reason: updates.checkFailed.message });
      return { text, kind: 'noAnswer', failed: true };
    }
    switch (current.kind) {
      case 'available':
        return {
          text: t('settings.about.available', { version: current.version }),
          kind: 'available',
          failed: false,
        };
      case 'downloading': {
        const percent = percentOf(current.received, current.total);
        const text = t('settings.about.downloading', { version: current.version });
        return {
          text: percent === null ? text : `${text} · ${Math.floor(percent)} %`,
          kind: 'downloading',
          failed: false,
        };
      }
      case 'ready':
        return {
          text: t('settings.about.ready', { version: current.version }),
          kind: 'ready',
          failed: false,
        };
      case 'restarting':
        return {
          text: t('settings.about.restarting', { version: current.version }),
          kind: 'restarting',
          failed: false,
        };
      case 'failed': {
        const why = t(failureKey(current.code), { reason: current.message });
        return {
          text: t('settings.about.failed.update', { version: current.version, why }),
          kind: 'failed',
          failed: true,
        };
      }
      case 'none':
        return updates.newest
          ? { text: t('settings.about.newest'), kind: 'newest', failed: false }
          : { text: '', kind: 'none', failed: false };
    }
  });

  /**
   * The one button: Check for updates, then Restart to update once a newer version is known, Try
   * again after a failure. It is one element, so the focus stays on it as it changes; none while the
   * update downloads or the app restarts.
   */
  let action = $derived.by((): { label: string; run: () => void; primary: boolean } | null => {
    const check = () => void updates.check();
    const install = () => void updates.install();
    if (updates.checking) return { label: t('settings.about.checking'), run: check, primary: false };
    if (current.kind === 'downloading' || current.kind === 'restarting') return null;
    if (!updates.checkFailed && (current.kind === 'available' || current.kind === 'ready'))
      return { label: t('update.restart'), run: install, primary: true };
    if (!updates.checkFailed && current.kind === 'failed' && canRetry(current.code))
      return { label: t('ui.tryAgain'), run: install, primary: false };
    return {
      label: updates.checkFailed ? t('ui.tryAgain') : t('settings.about.check'),
      run: check,
      primary: false,
    };
  });

  // ---- The programs, read each time the page opens ----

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
        ui.closeSettings();
        await openPicked(root.data, layout.projectId);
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

  /** What is wrong with the app and has no strip; the debug overrides in a debug build. */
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
        class={['min-w-0 wrap-anywhere', status.failed ? 'text-error' : 'text-muted']}
        role="status"
        data-update={status.kind}
      >
        {status.text}
      </div>
    </div>
    {#if app.info?.updateFeed && action}
      <Button
        variant={action.primary ? 'primary' : undefined}
        busy={updates.checking || updates.starting}
        onclick={action.run}
      >
        {action.label}
      </Button>
    {/if}
  </div>

  <CardList label={t('settings.about.updates')} density="settings" data-settings-group="updates">
    <SettingSwitch
      setting="updates.automatic"
      row="updates-automatic"
      label={t('settings.about.automatic')}
      needs={app.info?.updateFeed ? undefined : t('settings.about.noUpdates')}
    />
  </CardList>

  <CardList label={t('settings.about.programs')} density="settings" data-settings-group="programs">
    {#if unread !== null}
      <RowState label={t('settings.about.programs')} failed={unread} onretry={() => void readAgain()} />
    {:else}
      {#each ABOUT_PROGRAMS as { id, label } (id)}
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
        <div
          class="flex min-h-row-setting items-center gap-3 px-card py-2.5 [[data-card]>*+&]:min-h-[calc(var(--space-row-setting)+1px)]"
          data-problem={problem.id}
        >
          <span class="min-w-0 flex-1 wrap-anywhere select-text">{t(problem.key, problem.params)}</span>
          <ProblemAction action={problem.action} size="sm" variant="ghost" />
        </div>
      {/each}
    </CardList>
  {/if}
</SettingsPage>
