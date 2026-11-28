<script lang="ts" module>
  // The account that was looked at last, for the next time the page opens.
  const last = $state<{ id: string | null }>({ id: null });
</script>

<script lang="ts">
  // Settings, AI accounts: the accounts in the order
  // they were linked, and the chosen one by what each card is about: its e-mail under its name, its
  // sign-in, its limits at once with when each resets, what is known of the account (plan,
  // organization, folder, program) and where the vendor looks after the rest, what its organization
  // set, for an organization's account where its chats may continue, and its icon and colour. What
  // the CLI says of a signed-in account it has not said yet in this run is asked once, as the page
  // shows it.
  import { untrack } from 'svelte';
  import { labelProblem, MAX_LABEL, planText, PROGRAM, type LabelProblem } from '$lib/accounts/names';
  import { programOf } from '$lib/accounts/program';
  import { signedOut } from '$lib/accounts/signin';
  import { Button, CardList, EmptyState, Menu, SettingRow, Tip } from '$lib/components/ui';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { orgRules, SOURCE_TEXT, type OrgRule } from '$lib/policy/model';
  import type { AccountLook, ProfileView } from '$lib/runtime/types';
  import { accountFacts, accountWith } from '$lib/settings/index';
  import type { SettingsFocus } from '$lib/settings/sections';
  import { accounts, app, cli, link, policy, ui } from '$lib/stores';
  import AccountAbout from '../../accounts/AccountAbout.svelte';
  import { openAccountFolder } from '../../accounts/folder';
  import AccountLookPicker from '../../accounts/AccountLookPicker.svelte';
  import AccountMark from '../../accounts/AccountMark.svelte';
  import ContinueRules from '../../accounts/ContinueRules.svelte';
  import LimitsCard from '../../accounts/LimitsCard.svelte';
  import { programPage } from '../../accounts/program';
  import SignInCard from '../../accounts/SignInCard.svelte';
  import DetailHead from '../DetailHead.svelte';
  import MasterDetail from '../MasterDetail.svelte';

  const t = i18n.t;

  interface Row {
    id: string;
    view: ProfileView;
  }
  let rows = $derived(accounts.live.map((view): Row => ({ id: view.profile.id, view })));

  let chosen = $state<string | null>(
    untrack(() => (ui.chatId ? app.chat(ui.chatId)?.session.profileId : null) ?? last.id),
  );
  let renaming = $state(false);

  function choose(id: string): void {
    renaming = false;
    chosen = id;
    last.id = id;
  }

  // Opened at an account, or to link one.
  $effect(() => {
    const focus = ui.settings.focus;
    if (!focus?.account && focus?.dialog !== 'linkAccount') return;
    ui.focusTaken();
    untrack(() => {
      if (focus.account) choose(focus.account);
      if (focus.dialog === 'linkAccount') accounts.openLink();
    });
  });

  let shown = $derived((rows.find((row) => row.id === chosen) ?? rows[0])?.id ?? null);

  // Opened at a card not every account has (Search): at an account that has it, once.
  let placed: SettingsFocus | null = null;
  $effect(() => {
    const focus = ui.settings.focus;
    if (!focus?.row || focus.account || focus === placed) return;
    const id = accountWith(
      focus.row,
      untrack(() => shown),
      rows.map((row) => ({ id: row.id, facts: accountFacts(row.view) })),
    );
    if (id === undefined) return;
    placed = focus;
    untrack(() => {
      if (id !== shown) choose(id);
    });
  });

  $effect(() => {
    if (shown !== null) void policy.ensure(shown);
  });

  // Its e-mail and organization, where this run has not heard them yet.
  $effect(() => {
    const id = shown;
    if (id !== null) untrack(() => void accounts.learn(id));
  });

  // The page says what is, also what changed outside the app.
  void accounts.reload();

  let program = $derived(programOf(cli.info));

  const PROBLEM: Readonly<Record<LabelProblem, MessageKey>> = {
    empty: 'account.label.empty',
    tooLong: 'account.label.tooLong',
    unprintable: 'account.label.unprintable',
    taken: 'account.label.takenHere',
  };
  const others = (id: string): string[] =>
    accounts.live.filter((v) => v.profile.id !== id).map((v) => v.profile.label);

  function validate(id: string, label: string): string | null {
    const problem = labelProblem(label, others(id));
    return problem === null ? null : t(PROBLEM[problem], { max: MAX_LABEL });
  }

  async function rename(id: string, label: string): Promise<string | null> {
    const refused = await accounts.rename(id, label);
    if (refused === null) return null;
    return refused.code === 'labelTaken'
      ? t('account.label.takenHere')
      : t('settings.state.notSaved', { reason: refused.message });
  }

  const from = (rule: OrgRule): string =>
    rule.sources.map((s) => `${t(SOURCE_TEXT[s.kind])}: ${s.location}`).join('\n');

  /** Why the last change of an account's look was not saved, by account; until its next change. */
  let lookFailed = $state<Partial<Record<string, string>>>({});
  /**
   * The look last chosen for an account and not saved yet: the card shows it at once. One save of an
   * account's look runs at a time; what is chosen meanwhile goes in the next, only the last of it.
   */
  let wanted = $state.raw<Partial<Record<string, AccountLook>>>({});
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  const saving = new Set<string>();
  const lookOf = (view: ProfileView): AccountLook =>
    wanted[view.profile.id] ?? { color: view.profile.color, glyph: view.glyph };

  function restyle(view: ProfileView, change: Partial<AccountLook>): void {
    const id = view.profile.id;
    wanted = { ...wanted, [id]: { ...lookOf(view), ...change } };
    lookFailed = { ...lookFailed, [id]: undefined };
    if (!saving.has(id)) void save(id);
  }

  async function save(id: string): Promise<void> {
    saving.add(id);
    try {
      for (let look = wanted[id]; look; look = wanted[id]) {
        const refused = await accounts.setLook(id, look);
        // Chosen again meanwhile: that one is saved next, and only its answer counts.
        if (wanted[id] !== look) continue;
        wanted = { ...wanted, [id]: undefined };
        if (refused)
          lookFailed = { ...lookFailed, [id]: t('settings.state.notSaved', { reason: refused.message }) };
      }
    } finally {
      saving.delete(id);
    }
  }
</script>

<MasterDetail
  label={t('settings.nav.aiAccounts')}
  items={rows}
  selected={shown}
  onselect={choose}
  onrename={(id) => {
    choose(id);
    renaming = true;
  }}
  add={{ label: t('account.add'), run: () => accounts.openLink() }}
  item={({ view }) => ({
    label: view.profile.label,
    ...(link.busy(view.profile.id)
      ? { detail: t('account.signingIn') }
      : signedOut(view)
        ? { detail: t('account.signedOut') }
        : {}),
  })}
  loading={!accounts.ready}
  failed={accounts.failed && rows.length === 0 ? accounts.failed.message : null}
  onretry={() => void accounts.reload()}
>
  {#snippet mark(row: Row, size: 24 | 28)}<AccountMark account={row.view} {size} />{/snippet}

  {#snippet detail(row: Row)}
    {@const { id, view } = row}
    {@const rules = orgRules(policy.view(id))}
    <DetailHead
      title={view.profile.label}
      sub={view.email ?? planText(view)}
      bind:renaming
      rename={{
        value: view.profile.label,
        max: MAX_LABEL,
        validate: (label) => validate(id, label),
        save: (label) => rename(id, label),
      }}
    >
      {#snippet media()}<AccountMark account={view} size={44} />{/snippet}
      {#snippet menu()}
        <Menu.Item onselect={() => (renaming = true)}>{t('account.rename')}</Menu.Item>
        {#if view.profile.homeDir && !view.removed}
          <Menu.Item onselect={() => void openAccountFolder(id)}>{t('account.openFolder')}</Menu.Item>
        {/if}
        {#if view.signIn !== 'signedOut' && view.signIn !== 'needsSignIn'}
          <Menu.Item onselect={() => accounts.ask('signOut', id)}>{t('account.signOut')}</Menu.Item>
        {/if}
        <Menu.Divider />
        <Menu.Item danger onselect={() => accounts.ask('remove', id)}>{t('account.remove')}</Menu.Item>
      {/snippet}
    </DetailHead>

    {#if program.state === 'missing' || program.state === 'old'}
      <CardList
        label={t('account.card.program')}
        labelTone="plain"
        density="settings"
        data-settings-group="program"
      >
        <SettingRow
          tone="attention"
          label={program.state === 'old'
            ? t('link.account.tooOld', {
                program: PROGRAM,
                version: program.version,
                required: program.required,
              })
            : t('account.programMissing', { program: PROGRAM })}
        >
          <Button size="sm" onclick={() => void programPage()}>
            {t(program.state === 'old' ? 'link.account.update' : 'link.account.install')}
          </Button>
        </SettingRow>
      </CardList>
    {/if}

    <SignInCard {view} />

    {#if view.signIn === 'signedIn'}<LimitsCard {id} />{/if}

    <AccountAbout {view} />

    {#if rules.length > 0}
      <CardList
        label={t('account.card.rules')}
        labelTone="plain"
        density="settings"
        data-settings-group="organization-rules"
      >
        {#each rules as rule (rule.text)}
          <!-- Where it comes from: on hover, and for the keyboard on the row's focus. -->
          <Tip text={from(rule)} off={rule.sources.length === 0}>
            {#snippet children({ props })}
              <SettingRow
                {...props}
                label={t(rule.text, rule.params)}
                tone={rule.tone}
                tabindex={rule.sources.length > 0 ? 0 : undefined}
                class="focus-inset"
                data-org-rule={rule.text}
              />
            {/snippet}
          </Tip>
        {/each}
      </CardList>
    {/if}

    {#if view.plan?.kind === 'organization'}<ContinueRules {view} />{/if}

    <CardList label={t('mark.glyphs')} labelTone="plain" density="settings" data-settings-group="look">
      <div class="flex min-w-0 flex-col gap-2 px-3.5 py-[11px]" data-setting-row="look">
        <AccountLookPicker
          label={view.profile.label}
          look={lookOf(view)}
          onchange={(change) => restyle(view, change)}
        />
        {#if lookFailed[id]}
          <p class="text-label wrap-anywhere text-error" role="alert" data-look-failed>{lookFailed[id]}</p>
        {/if}
      </div>
    </CardList>
  {/snippet}

  {#snippet empty()}
    <EmptyState text={t('account.none')} />
  {/snippet}
</MasterDetail>
