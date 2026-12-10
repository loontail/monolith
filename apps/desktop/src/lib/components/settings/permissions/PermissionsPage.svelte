<script lang="ts">
  // Settings, Permissions: the rules that allow, ask about
  // and deny, of every project, of one project and of the organization. X takes a rule out of the file
  // it stands in; Undo puts it back. They are read from the files when the page opens. Until the
  // accounts are known it says so, and where they could not be read, why. Why the last read of the
  // rules failed, and the files it could not read, stand above the groups; what an earlier read found
  // stays below. A group says "No rules" only when the last read read every file: while it reads, or
  // where something could not be read, an empty group is left out. Another account leaves the rules
  // that show, out of reach, until its own are read.
  import { tick, untrack } from 'svelte';
  import {
    Button,
    CardList,
    EmptyState,
    ErrorState,
    Held,
    LoadingState,
    SettingRow,
    Steady,
  } from '$lib/components/ui';
  import { visibleLine } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { placeKey, LIST_LABELS, ruleGroups } from '$lib/permissions/model';
  import type { FileProblem } from '$lib/runtime/types';
  import { accounts, rules, settingsAccount, ui } from '$lib/stores';
  import { fileName, problemText, refusalText } from '$lib/tools/file';
  import AccountSelect from '../../accounts/AccountSelect.svelte';
  import RowState from '../RowState.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import RuleRow from './RuleRow.svelte';

  const t = i18n.t;

  // A link may name the account.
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
    untrack(() => void rules.open(account));
    return () => rules.close();
  });

  let groups = $derived(ruleGroups(rules.items));
  /** The first read of the account; later ones leave the list. */
  let reading = $derived(!rules.ready && rules.error === null);
  /** The last read read every file: a group without rules has none. */
  let whole = $derived(rules.ready && rules.error === null && rules.problems.length === 0);
  /** What the list shows: the account's rules once read, nothing where they could not be. */
  const listed = new Held(() => {
    if (rules.ready) return { groups, whole, problems: rules.problems, truncated: rules.truncated };
    return rules.error ? { groups: [], whole: false, problems: [], truncated: false } : null;
  });
  /** Between the groups of the page. */
  const LIST = 'grid grid-cols-[minmax(0,1fr)] gap-page-gap';

  const STATE = 'in-data-card:min-h-row-setting in-data-card:px-card';
  let retrying = $state(false);

  /**
   * The first control of what was read takes the focus from "Try again", else the page does; not when
   * the user went on elsewhere meanwhile.
   */
  async function handOn(from: Element | null, within: string): Promise<void> {
    await tick();
    const now = document.activeElement;
    if (now !== from && now !== document.body && now !== null) return;
    const next = document.querySelector<HTMLElement>(`[data-settings-page] ${within} button:not(:disabled)`);
    (next ?? document.querySelector<HTMLElement>('#settings-page'))?.focus();
  }

  /** "Try again" of the accounts keeps the focus while they are read. */
  async function readAccounts(): Promise<void> {
    const from = document.activeElement;
    retrying = true;
    await accounts.load();
    retrying = false;
    if (accounts.failed === null) await handOn(from, '');
  }

  /** "Try again" of the rules: the same, and then the first rule's X has it. */
  async function readRules(): Promise<void> {
    const from = document.activeElement;
    await rules.read();
    if (rules.ready && rules.error === null) await handOn(from, '[data-rules]');
  }

  function shown(problem: FileProblem): string | undefined {
    const not = rules.notShown;
    if (!not || placeKey(not.file) !== placeKey(problem.file)) return undefined;
    return refusalText(t, problem, not.error);
  }
</script>

<!-- Read for the first time, the accounts or the account's rules: its first list with one spinner,
     as every page of Settings waits. -->
{#snippet waiting()}
  <CardList label={t(LIST_LABELS.allow)} density="settings" data-rules="allow">
    <LoadingState scale="row" class={STATE} />
  </CardList>
{/snippet}

<SettingsPage title={t('settings.nav.permissions')}>
  {#snippet actions()}
    {#if id !== null}
      <AccountSelect value={id} onchange={(next) => settingsAccount.pick(next)} data-settings-account />
    {/if}
  {/snippet}
  {#if id === null}
    {#if !accounts.ready}
      {@render waiting()}
    {:else if accounts.failed !== null}
      <CardList density="settings" data-rules-accounts>
        <RowState
          label={t('settings.nav.aiAccounts')}
          busy={retrying}
          failed={accounts.failed.message}
          onretry={() => void readAccounts()}
        />
      </CardList>
    {:else}
      <CardList density="settings" data-rules-accounts>
        <SettingRow label={t('permissions.noAccounts')}>
          <Button size="sm" onclick={() => ui.showSection('aiAccounts')}>
            {t('permissions.addAccount')}
          </Button>
        </SettingRow>
      </CardList>
    {/if}
  {:else}
    {#if rules.error}
      <!-- Busy while it reads again: the button stays, and so does the focus. -->
      <CardList density="settings" data-rules-error>
        <ErrorState
          scale="row"
          class={STATE}
          text={t('permissions.notRead', { reason: rules.error.message })}
          actions={[{ label: t('ui.tryAgain'), busy: rules.loading, onclick: () => void readRules() }]}
        />
      </CardList>
    {/if}
    {#if reading && listed.value === undefined}
      {@render waiting()}
    {:else}
      <!-- The rules of the account before: out of reach until the account's own come. -->
      <Steady of={listed} scale="row" class={LIST} inert={listed.pending || undefined} data-rules-list>
        {#snippet children({ groups, whole, problems, truncated })}
          {#if problems.length > 0}
            <CardList density="settings" data-rules-problems>
              {#each problems as problem (placeKey(problem.file))}
                {@render unreadable(problem)}
              {/each}
            </CardList>
          {/if}
          {#each groups as group (group.list)}
            {#if whole || group.items.length > 0}
              <CardList label={t(LIST_LABELS[group.list])} density="settings" data-rules={group.list}>
                {#each group.items as item (item.key)}
                  <RuleRow {item} />
                {/each}
                {#if group.items.length === 0}
                  <EmptyState scale="row" class={STATE} text={t('permissions.none')} />
                {/if}
              </CardList>
            {/if}
          {/each}
          {#if truncated}
            <p class="text-label text-muted" data-rules-truncated>{t('permissions.truncated')}</p>
          {/if}
        {/snippet}
      </Steady>
    {/if}
  {/if}
</SettingsPage>

{#snippet unreadable(problem: FileProblem)}
  {@const managed = problem.scope.kind === 'managed'}
  {@const ofAccount = problem.scope.kind === 'user'}
  <SettingRow
    label={problemText(t, problem)}
    tip={visibleLine(problem.place)}
    tone="error"
    detail={shown(problem)}
    detailTone="error"
    data-file-problem={problem.code}
  >
    {#if !managed}
      <Button
        size="sm"
        aria-label={`${t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}: ${fileName(t, problem)}`}
        onclick={(event) => void rules.show(problem.file, event)}
      >
        {t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}
      </Button>
    {/if}
  </SettingRow>
{/snippet}
