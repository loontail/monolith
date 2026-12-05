<script lang="ts">
  // Settings, Tools: an account's MCP servers, skills,
  // plugins and hooks, each with its switch and its menu, and Add. The rows are read from the files
  // when the page opens; Claude Code runs only for a click. Until the accounts are known it says so,
  // and where they could not be read, why. A file that cannot be read stands above the groups (a
  // `.mcp.json` in MCP servers); what was read of the others is listed. Another account leaves the
  // rows that show, out of reach, until its own are read.
  import { untrack } from 'svelte';
  import {
    Button,
    CardList,
    EmptyState,
    ErrorState,
    Held,
    LoadingState,
    SettingRow,
    Steady,
    type SteadyOf,
  } from '$lib/components/ui';
  import { visibleLine } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FileProblem } from '$lib/runtime/types';
  import { accounts, settingsAccount, tools, ui } from '$lib/stores';
  import { fileName, problemText, refusalText } from '$lib/tools/file';
  import { GROUP_EMPTY, GROUP_LABEL, GROUPS, grouped } from '$lib/tools/model';
  import type { ToolsView } from '$lib/tools/port';
  import { problemKey } from '$lib/tools/store.svelte';
  import AccountSelect from '../../accounts/AccountSelect.svelte';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import AddDialog from './add/AddDialog.svelte';
  import PluginOptionsDialog from './PluginOptionsDialog.svelte';
  import RemoveDialog from './RemoveDialog.svelte';
  import ServerSignInDialog from './ServerSignInDialog.svelte';
  import ToolRow from './ToolRow.svelte';
  import UpdateDialog from './UpdateDialog.svelte';

  const t = i18n.t;

  // A link may name the account ("Manage tools" of the Context panel).
  $effect(() => {
    const asked = ui.settings.focus?.account;
    if (asked === undefined) return;
    settingsAccount.pick(asked);
    ui.focusTaken();
  });

  let id = $derived(settingsAccount.current?.profile.id ?? null);
  $effect(() => {
    const account = id;
    if (account === null) return;
    untrack(() => void tools.open(account));
  });
  $effect(() => () => tools.close());

  /** The first read of the account; later ones leave the rows. */
  let reading = $derived(tools.view === null && tools.error === null);
  /** What the list shows: the account's rows once read, nothing where they could not be. */
  const listed = new Held((): { view: ToolsView | null } | null => {
    if (tools.view) return { view: tools.view };
    return tools.error ? { view: null } : null;
  });
  /** The list as it shows: out of reach while another account's rows are read (the store keeps the rows before). */
  const list: SteadyOf<{ view: ToolsView | null }> = {
    get value() {
      return listed.value;
    },
    get pending() {
      return listed.pending || tools.switching;
    },
  };
  const LIST = 'grid grid-cols-[minmax(0,1fr)] gap-[22px]';
  const fileProblems = (view: ToolsView | null) =>
    (view?.problems ?? []).filter((p) => p.file.kind !== 'mcpJson');
  const serverProblems = (view: ToolsView | null) =>
    (view?.problems ?? []).filter((p) => p.file.kind === 'mcpJson');
  let retrying = $state(false);
  const STATE = 'in-data-card:min-h-14 in-data-card:px-3.5';
  /** A row of its own in a group: as high as a tool's of two lines. */
  const ROW = 'min-h-14';

  async function readAccounts(): Promise<void> {
    retrying = true;
    await accounts.load();
    retrying = false;
  }
</script>

<!-- Read for the first time, the accounts or the account's tools: its first group with one spinner,
     as every page of Settings waits. -->
{#snippet waiting()}
  <CardList label={t(GROUP_LABEL[GROUPS[0]])} density="settings" data-tools-reading>
    <LoadingState scale="row" class={STATE} />
  </CardList>
{/snippet}

<SettingsPage title={t('settings.nav.tools')}>
  {#snippet actions()}
    {#if id !== null}
      <AccountSelect value={id} onchange={(next) => settingsAccount.pick(next)} />
      <Button variant="primary" onclick={() => tools.startAdd()} data-tools-add>{t('tools.add')}</Button>
    {/if}
  {/snippet}
  {#if id === null}
    {#if !accounts.ready}
      {@render waiting()}
    {:else if accounts.failed !== null}
      <CardList density="settings" data-tools-accounts>
        <RowState
          label={t('settings.nav.aiAccounts')}
          busy={retrying}
          failed={accounts.failed.message}
          onretry={() => void readAccounts()}
        />
      </CardList>
    {:else}
      <CardList density="settings" data-tools-accounts>
        <SettingRow label={t('tools.noAccounts')}>
          <Button size="sm" onclick={() => ui.showSection('aiAccounts')}>{t('tools.addAccount')}</Button>
        </SettingRow>
      </CardList>
    {/if}
  {:else}
    {#if tools.error}
      <CardList density="settings" data-tools-error>
        <ErrorState
          scale="row"
          class={STATE}
          text={t('tools.notRead', { reason: tools.error.message })}
          actions={[{ label: t('ui.tryAgain'), busy: tools.reading, onclick: () => void tools.read() }]}
        />
      </CardList>
    {/if}
    {#if reading && listed.value === undefined}
      {@render waiting()}
    {:else}
      <!-- The rows of the account before: out of reach until the account's own come. -->
      <Steady of={list} scale="row" class={LIST} inert={list.pending || undefined} data-tools-list>
        {#snippet children({ view })}
          {@const groups = grouped(view)}
          {#if fileProblems(view).length > 0}
            <CardList density="settings" data-tools-problems>
              {#each fileProblems(view) as problem (problemKey(problem))}
                {@render unreadable(problem)}
              {/each}
            </CardList>
          {/if}
          <!-- Not read at all: nothing is said of the groups. -->
          {#each view === null ? [] : GROUPS as group (group)}
            <CardList
              label={t(GROUP_LABEL[group])}
              density="settings"
              data-tools-group={group}
              data-setting-row="tools-{group}"
            >
              {#if group === 'server'}
                {#each serverProblems(view) as problem (problemKey(problem))}
                  {@render unreadable(problem)}
                {/each}
                {#if view && view.serversCheckedAt === null}
                  {@render unchecked()}
                {/if}
              {/if}
              {#each groups[group] as row (row.id)}
                <ToolRow {row} rows={groups[group]} />
              {/each}
              {#if groups[group].length === 0 && !(group === 'server' && view?.serversCheckedAt === null)}
                <EmptyState scale="row" class={STATE} text={t(GROUP_EMPTY[group])} />
              {/if}
            </CardList>
          {/each}
          {#if view?.truncated}
            <p class="text-label text-muted" data-tools-truncated>{t('tools.truncated')}</p>
          {/if}
        {/snippet}
      </Steady>
    {/if}
  {/if}
</SettingsPage>

<RemoveDialog />
<PluginOptionsDialog />
<UpdateDialog />
<ServerSignInDialog />
<AddDialog />

{#snippet unchecked()}
  <!-- As high as a tool's row, and its button stays while the check runs (the focus stays on it). -->
  <SettingRow
    label={tools.checking ? t('tools.checking') : t('tools.notChecked')}
    tone={tools.checking ? 'fg' : 'muted'}
    detail={tools.checkError ? tools.checkError.message : undefined}
    detailTone="error"
    class={ROW}
    data-tools-unchecked
  >
    <Button
      variant="quiet"
      size="sm"
      busy={tools.checking}
      onclick={(event) => void tools.check(event)}
      data-tools-check
    >
      {t('tools.check')}
    </Button>
  </SettingRow>
{/snippet}

{#snippet unreadable(problem: FileProblem)}
  {@const managed = problem.scope.kind === 'managed'}
  {@const ofAccount = problem.scope.kind === 'user'}
  {@const failed = tools.problemErrors.get(problemKey(problem))}
  <SettingRow
    label={problemText(t, problem)}
    tip={visibleLine(problem.place)}
    tone="error"
    detail={failed ? refusalText(t, problem, failed) : undefined}
    detailTone="error"
    class={ROW}
    data-file-problem={problem.code}
  >
    {#if !managed}
      <Button
        variant="quiet"
        size="sm"
        aria-label={`${t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}: ${fileName(t, problem)}`}
        onclick={(event) => void tools.showProblem(problem, event)}
      >
        {t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}
      </Button>
    {/if}
  </SettingRow>
{/snippet}
