<script lang="ts">
  // Settings, Permissions (docs/design/redesign/context-tools.md 2.9): the rules that allow, ask about
  // and deny, of every project, of one project and of the organization. X takes a rule out of the file
  // it stands in; Undo puts it back. They are read from the files when the page opens.
  import { untrack } from 'svelte';
  import { Button, CardList, EmptyState, ErrorState, LoadingState, SettingRow } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { placeKey, LIST_LABELS, ruleGroups } from '$lib/permissions/model';
  import type { FileProblem } from '$lib/runtime/types';
  import { accounts, rules, settingsAccount, ui } from '$lib/stores';
  import { fileName, problemText, refusalText } from '$lib/tools/file';
  import AccountPick from '../AccountPick.svelte';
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
  let reading = $derived(rules.loading && !rules.ready);

  const STATE = 'in-data-card:min-h-[42px] in-data-card:px-3.5';

  function shown(problem: FileProblem): string | undefined {
    const not = rules.notShown;
    if (!not || placeKey(not.file) !== placeKey(problem.file)) return undefined;
    return refusalText(t, problem, not.error);
  }
</script>

<SettingsPage title={t('settings.nav.permissions')}>
  {#snippet actions()}<AccountPick />{/snippet}
  {#if id === null}
    {#if accounts.ready}
      <CardList density="settings">
        <SettingRow label={t('permissions.noAccounts')}>
          <Button size="sm" onclick={() => ui.showSection('aiAccounts')}>
            {t('permissions.addAccount')}
          </Button>
        </SettingRow>
      </CardList>
    {/if}
  {:else}
    {#each groups as group, i (group.list)}
      <CardList label={t(LIST_LABELS[group.list])} density="settings" data-rules={group.list}>
        {#if i === 0 && reading}
          <LoadingState scale="row" class={STATE} text={t('permissions.reading')} />
        {:else if i === 0 && rules.error && !rules.ready}
          <ErrorState
            scale="row"
            class={STATE}
            text={t('permissions.notRead', { reason: rules.error.message })}
            actions={[{ label: t('ui.tryAgain'), onclick: () => void rules.read() }]}
          />
        {:else}
          {#each group.items as item (item.key)}
            <RuleRow {item} />
          {/each}
          {#if i === 0}
            {#each rules.problems as problem (placeKey(problem.file))}
              {@render unreadable(problem)}
            {/each}
          {/if}
          {#if group.items.length === 0 && (i > 0 || rules.problems.length === 0)}
            <EmptyState scale="row" class={STATE} text={t('permissions.none')} />
          {/if}
        {/if}
      </CardList>
    {/each}
    {#if rules.truncated}
      <p class="text-label text-muted" data-rules-truncated>{t('permissions.truncated')}</p>
    {/if}
  {/if}
</SettingsPage>

{#snippet unreadable(problem: FileProblem)}
  {@const managed = problem.scope.kind === 'managed'}
  {@const ofAccount = problem.scope.kind === 'user'}
  <SettingRow
    label={problemText(t, problem)}
    tip={problem.place}
    tone="error"
    detail={shown(problem)}
    detailTone="error"
    data-file-problem={problem.code}
  >
    {#if !managed}
      <Button
        size="sm"
        aria-label={`${t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}: ${fileName(t, problem)}`}
        onclick={() => void rules.show(problem.file)}
      >
        {t(ofAccount ? 'tools.file.showInFolder' : 'tools.file.open')}
      </Button>
    {/if}
  </SettingRow>
{/snippet}
